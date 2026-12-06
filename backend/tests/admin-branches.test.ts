import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/config/database.js';
import { app } from '../src/app.js';
import type { RoleName } from '@prisma/client';

const database = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL);
const isolated = process.env.NODE_ENV === 'test' && database && ['localhost', '127.0.0.1', '::1', '[::1]'].includes(database.hostname) && /_test$/.test(database.pathname);
const tag = 'adm-' + randomUUID().slice(0, 8);
const password = 'Assignment-Fixture-2026-Strong';

describe.skipIf(!isolated)('Admin branch assignment', () => {
  let a: string, b: string, archived: string;
  let admin: ReturnType<typeof request.agent>, manager: ReturnType<typeof request.agent>;
  let csrf: string, passwordHash: string;
  const ids: Record<string, string> = {};

  async function employee(label: string, role: RoleName, shops: string[] = [], status: 'ACTIVE' | 'INACTIVE' | 'LOCKED' = 'ACTIVE', archivedAt: Date | null = null) {
    const roleRow = await prisma.role.findUnique({ where: { name: role } }) ?? await prisma.role.upsert({ where: { name: role }, create: { name: role }, update: {} }).catch(() => prisma.role.findUniqueOrThrow({ where: { name: role } }));
    const user = await prisma.user.create({ data: {
      fullName: tag + ' ' + label, email: tag + '-' + label + '@restaurant.test', roleId: roleRow.id, passwordHash, status, archivedAt,
      ...(role === 'MANAGER' ? { managerAssignments: { create: shops.map(shopId => ({ shopId })) } } : { employeeAssignments: { create: shops.map(shopId => ({ shopId })) } }),
    } });
    ids[label] = user.id;
    return user;
  }
  async function login(email: string) {
    const agent = request.agent(app);
    const response = await agent.post('/api/auth/login').send({ email, password });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return { agent, csrf: response.body.data.csrfToken as string };
  }
  const candidates = (branch: string) => '/api/admin/branches/' + branch + '/eligible-employees';
  const assignPath = (branch: string) => '/api/admin/branches/' + branch + '/assign-employee';
  function assign(branch: string, userId: string) {
    return admin.post(assignPath(branch)).set('X-CSRF-Token', csrf).send({ userId });
  }

  beforeAll(async () => {
    passwordHash = await argon2.hash(password);
    a = (await prisma.shop.create({ data: { code: tag + '-a', name: 'Branch assignment A', timezone: 'America/New_York', settings: { create: { timezone: 'America/New_York' } } } })).id;
    b = (await prisma.shop.create({ data: { code: tag + '-b', name: 'Branch assignment B' } })).id;
    archived = (await prisma.shop.create({ data: { code: tag + '-x', name: 'Archived test branch', active: false, archivedAt: new Date(), isOpen: false } })).id;
    for (const role of ['WAITER', 'CASHIER', 'KITCHEN_STAFF', 'OUTLET'] as const) {
      await employee(role.toLowerCase(), role);
    }
    await employee('manager-other', 'MANAGER', [b]);
    await employee('manager-here', 'MANAGER', [a]);
    await employee('occupied', 'WAITER', [b]);
    await employee('on-archived', 'OUTLET', [archived]);
    await employee('inactive', 'WAITER', [], 'INACTIVE');
    await employee('locked', 'CASHIER', [], 'LOCKED');
    await employee('archived-user', 'WAITER', [], 'ACTIVE', new Date());
    const adminUser = await employee('admin', 'ADMIN');
    const adminLogin = await login(adminUser.email); admin = adminLogin.agent; csrf = adminLogin.csrf;
    const managerLogin = await login(tag + '-manager-other@restaurant.test'); manager = managerLogin.agent;
  }, 30000);

  it('lists eligible unassigned staff and other-branch managers only, with search, role, pagination and safe fields', async () => {
    const result = await admin.get(candidates(a)).query({ search: tag, limit: 100 });
    expect(result.status).toBe(200);
    expect(result.body.data.items.map((row: any) => row.id).sort()).toEqual(['waiter','cashier','kitchen_staff','outlet','manager-other'].map(label => ids[label]).sort());
    expect(result.body.data.items[0]).not.toHaveProperty('passwordHash');
    expect(result.body.data.items[0]).not.toHaveProperty('sessions');
    const filtered = await admin.get(candidates(a)).query({ search: tag, role: 'OUTLET' });
    expect(filtered.body.data.items.map((row: any) => row.id)).toEqual([ids.outlet]);
    const page = await admin.get(candidates(a)).query({ search: tag, limit: 2, page: 2 });
    expect(page.body.data.pagination).toMatchObject({ total: 5, page: 2, pages: 3 });
    expect(page.body.data.items).toHaveLength(2);
    expect((await manager.get(candidates(a))).status).toBe(403);
    expect((await admin.get(candidates(archived))).status).toBe(409);
    expect((await admin.get(candidates('missing'))).status).toBe(404);
  });

  it('adds a second branch to an existing manager and revokes stale sessions without losing previous branch', async () => {
    const assigned = await assign(a, ids['manager-other']);
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
    expect(assigned.body.data.managerAssignments.map((row: any) => row.shopId).sort()).toEqual([a,b].sort());
    expect(await prisma.session.count({ where: { userId: ids['manager-other'], revokedAt: null } })).toBe(0);
    expect((await assign(a, ids['manager-other'])).status).toBe(200);
    expect(await prisma.auditLog.count({ where: { resourceId: ids['manager-other'], action: 'EMPLOYEE_BRANCH_ASSIGNED' } })).toBe(1);
    const roster = await admin.get('/api/admin/users').query({ branchId: a, search: tag });
    expect(roster.body.data.items.some((row: any) => row.id === ids['manager-other'])).toBe(true);
  });

  it('assigns each frontline role, prevents second branches, and excludes newly assigned users', async () => {
    for (const role of ['waiter','cashier','kitchen_staff','outlet']) {
      expect((await assign(a, ids[role])).status).toBe(200);
      expect(await prisma.employeeShopAssignment.count({ where: { userId: ids[role], shopId: a } })).toBe(1);
      expect((await assign(b, ids[role])).status).toBe(409);
      expect((await assign(a, ids[role])).status).toBe(200);
      expect(await prisma.auditLog.count({ where: { resourceId: ids[role], action: 'EMPLOYEE_BRANCH_ASSIGNED' } })).toBe(1);
    }
    const list = await admin.get(candidates(a)).query({ search: tag });
    expect(list.body.data.items).toHaveLength(0);
  });

  it('rejects ineligible users, archived branches, missing records and unauthorized writes', async () => {
    for (const label of ['occupied','on-archived','inactive','locked','archived-user','admin']) expect((await assign(a, ids[label])).status).toBe(409);
    expect((await assign(archived, ids.waiter)).status).toBe(409);
    expect((await assign('missing', ids.waiter)).status).toBe(404);
    expect((await assign(a, 'not-a-user')).status).toBe(404);
    // Re-login after the session revocation tested above.
    const newer = await login(tag + '-manager-other@restaurant.test');
    expect((await newer.agent.post(assignPath(a)).set('X-CSRF-Token', newer.csrf).send({ userId: ids.waiter })).status).toBe(403);
    expect((await admin.post(assignPath(a)).send({ userId: ids.waiter })).status).toBe(403);
  });

  it('serializes simultaneous assignment attempts to two branches', async () => {
    const racer = await employee('race', 'WAITER');
    const results = await Promise.all([assign(a, racer.id), assign(b, racer.id)]);
    expect(results.map(item => item.status).sort()).toEqual([200,409]);
    expect(await prisma.employeeShopAssignment.count({ where: { userId: racer.id } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { resourceId: racer.id, action: 'EMPLOYEE_BRANCH_ASSIGNED' } })).toBe(1);
  });

  it('allows an admin to create and keep employees unassigned, but disallows multiple frontline branches', async () => {
    const result = await admin.post('/api/admin/users').set('X-CSRF-Token', csrf).send({ fullName: tag + ' new', email: tag + '-new@restaurant.test', role: 'OUTLET', shopIds: [] });
    expect(result.status, JSON.stringify(result.body)).toBe(201);
    const userId = result.body.data.id;
    expect(await prisma.employeeShopAssignment.count({ where: { userId } })).toBe(0);
    expect((await assign(a, userId)).status).toBe(200);
    const update = await admin.patch('/api/admin/users/' + userId).set('X-CSRF-Token', csrf).send({ shopIds: [a,b] });
    expect(update.status).toBe(400);
    expect((await admin.patch('/api/admin/users/' + userId).set('X-CSRF-Token', csrf).send({ shopIds: [] })).status).toBe(200);
    expect((await admin.get(candidates(b)).query({ search: tag, role: 'OUTLET' })).body.data.items.some((row: any) => row.id === userId)).toBe(true);
  });

  it('uses default timezone on creation but preserves existing timezone on edits without timezone input', async () => {
    const created = await admin.post('/api/admin/branches').set('X-CSRF-Token', csrf).send({ name: 'Default time branch', code: tag + '-tz', address: '', phone: '' });
    expect(created.status).toBe(201);
    expect(created.body.data.timezone).toBe('Asia/Kolkata');
    expect((await prisma.shopSettings.findUnique({ where: { shopId: created.body.data.id } }))?.timezone).toBe('Asia/Kolkata');
    const patched = await admin.patch('/api/admin/branches/' + a).set('X-CSRF-Token', csrf).send({ name: 'Renamed branch', address: '' });
    expect(patched.status, JSON.stringify(patched.body)).toBe(200);
    expect(patched.body.data.timezone).toBe('America/New_York');
    expect((await prisma.shopSettings.findUnique({ where: { shopId: a } }))?.timezone).toBe('America/New_York');
  });
});
