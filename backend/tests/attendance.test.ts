import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { prisma } from '../src/config/database.js';

const database = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL);
const isolated = process.env.NODE_ENV === 'test' && database && /_test$/.test(database.pathname);
const tag = randomUUID().slice(0, 8);
const password = 'Attendance-Fixture-2026';

describe.skipIf(!isolated)('shift attendance', () => {
  let shopId: string;
  let workerId: string;
  let supervisorId: string;
  let coworkerId: string;
  const accounts = new Map<string, { agent: ReturnType<typeof request.agent>; csrf: string }>();

  beforeAll(async () => {
    const shop = await prisma.shop.create({ data: { code: `ATT-${tag}`, name: 'Attendance test branch', isOpen: true } });
    shopId = shop.id;
    const secret = await argon2.hash(password);
    for (const [label, name] of [['supervisor', 'MANAGER'], ['worker', 'WAITER'], ['coworker', 'CASHIER']] as const) {
      const role = await prisma.role.upsert({ where: { name }, create: { name }, update: {} });
      const email = `attendance.${label}.${tag}@restaurant.test`;
      const user = await prisma.user.create({ data: { email, fullName: label, passwordHash: secret, roleId: role.id } });
      if (label === 'supervisor') {
        supervisorId = user.id;
        await prisma.managerShopAssignment.create({ data: { shopId, userId: user.id } });
      } else {
        if (label === 'worker') workerId = user.id;
        else coworkerId = user.id;
        await prisma.employeeShopAssignment.create({ data: { shopId, userId: user.id } });
      }
      const agent = request.agent(app);
      const login = await agent.post('/api/auth/login').send({ email, password });
      expect(login.status, JSON.stringify(login.body)).toBe(200);
      accounts.set(label, { agent, csrf: login.body.data.csrfToken });
    }
  }, 20_000);

  const basePath = () => `/api/employees/${shopId}`;
  function patch(label: string, path: string, body: object) {
    const { agent, csrf } = accounts.get(label)!;
    return agent.patch(`${basePath()}${path}`).set('X-CSRF-Token', csrf).send(body);
  }

  async function schedule(userId: string, name: string, startsAt: Date, endsAt: Date) {
    const { agent, csrf } = accounts.get('supervisor')!;
    const response = await agent.post(`${basePath()}/shifts`).set('X-CSRF-Token', csrf).send({ userId, name, startsAt, endsAt });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return response.body.data.id as string;
  }

  it('records one staff check-in under concurrent retries, checks out, and preserves manager correction history', async () => {
    const startsAt = new Date(Date.now() - 45 * 60_000);
    const endsAt = new Date(Date.now() + 45 * 60_000);
    const id = await schedule(workerId, 'Dining floor', startsAt, endsAt);
    const other = await schedule(coworkerId, 'Cash counter', startsAt, endsAt);
    const list = await accounts.get('worker')!.agent.get(`${basePath()}/my-shifts`);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.data.map(({ id }: { id: string }) => id)).toEqual([id]);
    const own = `/my-shifts/${id}/attendance`;
    const duplicatePunches = await Promise.all([patch('worker', own, { action: 'CHECK_IN' }), patch('worker', own, { action: 'CHECK_IN' })]);
    for (const response of duplicatePunches) expect(response.status, JSON.stringify(response.body)).toBe(200);
    const firstTime = duplicatePunches[0].body.data.checkedInAt;
    expect(duplicatePunches[1].body.data.checkedInAt).toBe(firstTime);
    expect(await prisma.auditLog.count({ where: { action: 'SHIFT_CHECKED_IN', resourceId: id } })).toBe(1);
    expect(await prisma.shiftAttendance.count({ where: { shiftId: other } })).toBe(0);
    const checkout = await patch('worker', own, { action: 'CHECK_OUT' });
    expect(checkout.status, JSON.stringify(checkout.body)).toBe(200);
    expect(checkout.body.data.checkedOutAt).toBeTruthy();

    const correctedTime = new Date(startsAt.getTime() + 5 * 60_000).toISOString();
    const reason = 'Verified arrival time on opening roster';
    const correction = await patch('supervisor', `/shifts/${id}/attendance`, { checkedInAt: correctedTime, checkedOutAt: checkout.body.data.checkedOutAt, reason });
    expect(correction.status, JSON.stringify(correction.body)).toBe(200);
    expect(correction.body.data.checkedInAt).toBe(correctedTime);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'SHIFT_ATTENDANCE_CORRECTED', resourceId: id } });
    expect(audit).toMatchObject({ actorId: supervisorId, shopId, reason, beforeJson: { checkedInAt: firstTime }, afterJson: { checkedInAt: correctedTime } });
    const { agent, csrf } = accounts.get('supervisor')!;
    const remove = await agent.delete(`${basePath()}/shifts/${id}`).set('X-CSRF-Token', csrf);
    expect(remove.body.error.code).toBe('SHIFT_HISTORY_PROTECTED');
  });

  it('honors the staff check-in window and preserves a history row when recorded times are cleared', async () => {
    const id = await schedule(workerId, 'Future scheduled work', new Date(Date.now() + 4 * 3600000), new Date(Date.now() + 5 * 3600000));
    const early = await patch('worker', `/my-shifts/${id}/attendance`, { action: 'CHECK_IN' });
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('ATTENDANCE_CHECK_IN_WINDOW');
    const historical = await schedule(workerId, 'Previous day', new Date(Date.now() - 26 * 3600000), new Date(Date.now() - 23 * 3600000));
    const url = `/shifts/${historical}/attendance`;
    const checkedInAt = new Date(Date.now() - 25 * 3600000).toISOString();
    const checkedOutAt = new Date(Date.now() - 24 * 3600000).toISOString();
    const initial = await patch('supervisor', url, { checkedInAt, checkedOutAt, reason: 'Rebuilt from the paper sign-in sheet' });
    expect(initial.status, JSON.stringify(initial.body)).toBe(200);
    const cleared = await patch('supervisor', url, { checkedInAt: null, checkedOutAt: null, reason: 'Manager confirmed the paper row belonged to a different date' });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(await prisma.shiftAttendance.findUnique({ where: { shiftId: historical } })).toMatchObject({ checkedInAt: null, checkedOutAt: null });
    expect(await prisma.auditLog.count({ where: { action: 'SHIFT_ATTENDANCE_CORRECTED', resourceId: historical } })).toBe(2);
  });
});
