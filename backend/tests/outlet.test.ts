import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/config/database.js';
import { app } from '../src/app.js';
import { completeEndedServiceShifts } from '../src/jobs/serviceShifts.js';

// Never run the fixtures against a live database. They create real orders,
// payments, accounting rows and stock movements and retain them for inspection.
const database = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL);
const isolated = process.env.NODE_ENV === 'test' && database && ['localhost', '127.0.0.1', '::1', '[::1]'].includes(database.hostname) && /_test$/.test(database.pathname);
const tag = randomUUID().slice(0, 8);
const password = 'Outlet-Fixture-2026-Strong';

describe.skipIf(!isolated)('Outlet Phase 3 direct sales', () => {
  let shopId: string;
  let otherShopId: string;
  let menuItemId: string;
  let foreignMenuId: string;
  let pausedMenuId: string;
  let stockId: string;
  let outletId: string;
  let shiftId: string;
  let secondShiftId: string;
  let expiredId: string;
  let futureId: string;
  let cancelledId: string;
  let wrongTypeId: string;
  let unassignedId: string;
  const clients = new Map<string, { agent: ReturnType<typeof request.agent>; csrf: string; userId: string }>();

  async function makeTask(userId: string, startOffset: number, endOffset: number, type: 'SERVICE_SHIFT' | 'CHECKLIST' | 'STOCK_CHECK' = 'SERVICE_SHIFT', status: 'SCHEDULED' | 'CANCELLED' = 'SCHEDULED') {
    return (await prisma.taskAssignment.create({ data: {
      shopId, title: 'Outlet test task', operationalType: type, status,
      scheduledStart: new Date(Date.now() + startOffset), scheduledEnd: new Date(Date.now() + endOffset),
      members: { create: { userId } },
    } })).id;
  }

  beforeAll(async () => {
    shopId = (await prisma.shop.create({ data: { code: `OUTLET-${tag}`, name: 'Outlet test branch', settings: { create: { taxPercent: '5.00', dineInAvailable: false, takeawayAvailable: false } } } })).id;
    otherShopId = (await prisma.shop.create({ data: { code: `OTHER-${tag}`, name: 'Other branch' } })).id;
    const category = await prisma.menuCategory.create({ data: { shopId, name: 'Outlet menu' } });
    const foreignCategory = await prisma.menuCategory.create({ data: { shopId: otherShopId, name: 'Other menu' } });
    menuItemId = (await prisma.menuItem.create({ data: { categoryId: category.id, name: 'Tea', price: '20.10' } })).id;
    pausedMenuId = (await prisma.menuItem.create({ data: { categoryId: category.id, name: 'Paused dish', price: '20.10', soldOut: true } })).id;
    foreignMenuId = (await prisma.menuItem.create({ data: { categoryId: foreignCategory.id, name: 'Other dish', price: '20.10' } })).id;
    const stockCategory = await prisma.inventoryCategory.create({ data: { shopId, name: 'Outlet ingredients' } });
    stockId = (await prisma.inventoryItem.create({ data: { shopId, categoryId: stockCategory.id, name: 'Tea leaves', unit: 'kg', quantity: '10', stockValue: '200', minimum: '0' } })).id;
    await prisma.recipe.create({ data: { menuItemId, ingredients: { create: { inventoryItemId: stockId, quantity: '0.1', unit: 'kg' } } } });
    const passwordHash = await argon2.hash(password);
    for (const roleName of ['OUTLET', 'WAITER', 'MANAGER', 'ADMIN'] as const) {
      const role = await prisma.role.upsert({ where: { name: roleName }, create: { name: roleName }, update: {} });
      const email = `outlet-${tag}-${roleName.toLowerCase()}@restaurant.test`;
      const user = await prisma.user.create({ data: { roleId: role.id, fullName: roleName, email, passwordHash } });
      if (roleName === 'MANAGER') await prisma.managerShopAssignment.create({ data: { shopId, userId: user.id } });
      else if (roleName !== 'ADMIN') await prisma.employeeShopAssignment.create({ data: { shopId, userId: user.id } });
      const agent = request.agent(app);
      const login = await agent.post('/api/auth/login').send({ email, password });
      expect(login.status, JSON.stringify(login.body)).toBe(200);
      clients.set(roleName, { agent, csrf: login.body.data.csrfToken, userId: user.id });
    }
    outletId = clients.get('OUTLET')!.userId;
    shiftId = await makeTask(outletId, -60_000, 3_600_000);
    secondShiftId = await makeTask(outletId, -60_000, 3_600_000);
    expiredId = await makeTask(outletId, -120_000, -60_000);
    futureId = await makeTask(outletId, 3_600_000, 7_200_000);
    cancelledId = await makeTask(outletId, -60_000, 3_600_000, 'SERVICE_SHIFT', 'CANCELLED');
    wrongTypeId = await makeTask(outletId, -60_000, 3_600_000, 'CHECKLIST');
    unassignedId = await makeTask(clients.get('WAITER')!.userId, -60_000, 3_600_000);
  }, 30_000);

  function post(role: string, path: string, body: object, key?: string) {
    const { agent, csrf } = clients.get(role)!;
    const call = agent.post(path).set('X-CSRF-Token', csrf);
    if (key) call.set('Idempotency-Key', key);
    return call.send(body);
  }
  const path = (taskId: string, branch = shopId) => `/api/operations/${branch}/tasks/${taskId}/complete-outlet-sale`;
  const body = (id = menuItemId, quantity = 2, unitPrice = '20.10', taxRate = '5') => ({ taxRate, items: [{ menuItemId: id, quantity, unitPrice }] });

  it('allows managers and admins to assign service, checklist and stock tasks to Outlet', async () => {
    for (const role of ['MANAGER', 'ADMIN']) {
      const { agent } = clients.get(role)!;
      const staff = await agent.get(`/api/tasks/${shopId}/assignees`);
      expect(staff.status).toBe(200);
      expect(staff.body.data.items.some((row: { id: string }) => row.id === outletId)).toBe(true);
      for (const type of ['SERVICE_SHIFT', 'CHECKLIST', 'STOCK_CHECK']) {
        const result = await post(role, `/api/tasks/${shopId}`, {
          title: `Outlet ${type}`, operationalType: type, memberIds: [outletId],
          scheduledStart: new Date(Date.now() - 60_000).toISOString(),
          scheduledEnd: new Date(Date.now() + 3_600_000).toISOString(),
        });
        expect(result.status, JSON.stringify(result.body)).toBe(201);
      }
    }
    const assigned = await clients.get('OUTLET')!.agent.get(`/api/tasks/${shopId}`);
    expect(assigned.status).toBe(200);
    expect(assigned.body.data.every((task: { members: { userId: string }[] }) => task.members.some(member => member.userId === outletId))).toBe(true);
  });

  it('requires exact assigned active service shift, Outlet role, and branch access', async () => {
    for (const id of [expiredId, futureId, cancelledId, wrongTypeId, unassignedId]) {
      const result = await post('OUTLET', path(id), body(), randomUUID());
      expect(result.status, JSON.stringify(result.body)).toBe(403);
      expect(result.body.error.code).toBe('OUTLET_SHIFT_REQUIRED');
    }
    for (const role of ['WAITER', 'MANAGER', 'ADMIN']) {
      expect((await post(role, path(shiftId), body(), randomUUID())).status).toBe(403);
    }
    expect((await post('OUTLET', path(shiftId, otherShopId), body(), randomUUID())).status).toBe(403);
    expect((await post('OUTLET', `/api/orders/${shopId}`, { type: 'TAKEAWAY', items: [{ menuItemId, quantity: 1 }] }, randomUUID())).status).toBe(403);
    expect((await clients.get('OUTLET')!.agent.get(`/api/orders/${shopId}`)).status).toBe(403);
    expect((await clients.get('OUTLET')!.agent.get(`/api/menu/${shopId}`)).status).toBe(200);
    expect((await post('OUTLET', path(shiftId), body())).status).toBe(400);
    expect(await prisma.order.count({ where: { shopId } })).toBe(0);
  });

  it('rejects foreign, paused, duplicate, zero-quantity or changed-price dishes and taxes', async () => {
    for (const rejected of [body(foreignMenuId), body(pausedMenuId), body(menuItemId, 2, '1.00'), body(menuItemId, 2, '20.10', '0')]) {
      expect((await post('OUTLET', path(shiftId), rejected, randomUUID())).status).toBe(409);
    }
    expect((await post('OUTLET', path(shiftId), body(menuItemId, 0), randomUUID())).status).toBe(400);
    const duplicate = body();
    duplicate.items.push(duplicate.items[0]);
    expect((await post('OUTLET', path(shiftId), duplicate, randomUUID())).status).toBe(400);
    expect(await prisma.order.count({ where: { shopId } })).toBe(0);
  });

  it('records a complete sale, invoice, manual collection, recognized revenue and stock usage without a kitchen ticket', async () => {
    const key = randomUUID();
    const result = await post('OUTLET', path(shiftId), body(), key);
    expect(result.status, JSON.stringify(result.body)).toBe(201);
    const data = result.body.data;
    expect(data).toMatchObject({ subtotal: '40.20', tax: '2.01', total: '42.21' });
    const order = await prisma.order.findUniqueOrThrow({ where: { id: data.id }, include: { items: true, invoices: true, payments: true, kitchenTickets: true, costSnapshots: true } });
    expect(order.status).toBe('COMPLETED');
    expect(order.createdById).toBe(outletId);
    expect(order.recognizedAt).not.toBeNull();
    expect(order.confirmedTotal?.toFixed(2)).toBe('42.21');
    expect(order.customerName).toBeNull();
    expect(order.visitId).toBeNull();
    expect(order.tableSessionId).toBeNull();
    expect(order.kitchenTickets).toHaveLength(0);
    expect(order.invoices).toHaveLength(1);
    expect(order.payments).toHaveLength(1);
    expect(order.payments[0]).toMatchObject({ status: 'SUCCEEDED', methodCode: 'OTHER', verification: 'MANUAL', confirmedById: outletId });
    expect(order.items[0].preparationStatus).toBe('READY');
    expect(order.costSnapshots[0].ingredientsCost?.toFixed(2)).toBe('4.00');
    expect((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: stockId } })).quantity.toFixed(3)).toBe('9.800');
    expect(await prisma.inventoryTransaction.count({ where: { itemId: stockId, type: 'SALE_USAGE' } })).toBe(1);
    const journals = await prisma.accountingJournal.findMany({ where: { shopId, sourceId: { in: [order.id, order.payments[0].id] } }, include: { lines: true } });
    expect(journals.map(j => j.kind).sort()).toEqual(['COLLECTION', 'SALE']);
    for (const journal of journals) expect(journal.lines.reduce((sum, line) => sum.plus(line.debit).minus(line.credit), order.total.minus(order.total)).isZero()).toBe(true);
    expect(await prisma.auditLog.count({ where: { shopId, action: 'OUTLET_SALE_COMPLETED', resourceId: order.id } })).toBe(1);
    expect((await prisma.taskAssignment.findUniqueOrThrow({ where: { id: shiftId } })).status).toBe('IN_PROGRESS');
    const replay = await post('OUTLET', path(shiftId), body(), key);
    expect(replay.status).toBe(200);
    expect(replay.body.data).toEqual(data);
    expect((await post('OUTLET', path(shiftId), body(menuItemId, 3), key)).status).toBe(409);
    expect((await post('OUTLET', path(secondShiftId), body(), key)).status).toBe(409);
    expect(await prisma.order.count({ where: { shopId } })).toBe(1);
    const report = await clients.get('MANAGER')!.agent.get(`/api/reports/${shopId}/sales?start=${encodeURIComponent(new Date(Date.now() - 120_000).toISOString())}`);
    expect(report.status).toBe(200);
    expect(report.body.data).toMatchObject({ revenue: '40.20', salesTax: '2.01', grossCollections: '42.21', orderCount: 1 });
  });

  it('deduplicates simultaneous retries, permits subsequent identical sales, and replays after the shift ends', async () => {
    const key = randomUUID();
    const [first, second] = await Promise.all([post('OUTLET', path(secondShiftId), body(), key), post('OUTLET', path(secondShiftId), body(), key)]);
    expect([first.status, second.status].sort()).toEqual([200, 201]);
    expect(first.body.data.id).toBe(second.body.data.id);
    const next = await post('OUTLET', path(secondShiftId), body(), randomUUID());
    expect(next.status, JSON.stringify(next.body)).toBe(201);
    expect(next.body.data.id).not.toBe(first.body.data.id);
    expect((await post('OUTLET', `/api/tasks/${shopId}/${secondShiftId}/complete`, {})).body.error.code).toBe('SERVICE_SHIFT_AUTO_COMPLETE');
    await prisma.taskAssignment.update({ where: { id: secondShiftId }, data: { scheduledEnd: new Date(Date.now() - 1) } });
    const replay = await post('OUTLET', path(secondShiftId), body(), key);
    expect(replay.status).toBe(200);
    expect(replay.body.data.id).toBe(first.body.data.id);
    expect((await post('OUTLET', path(secondShiftId), body(), randomUUID())).status).toBe(403);
    await completeEndedServiceShifts();
    expect((await prisma.taskAssignment.findUniqueOrThrow({ where: { id: secondShiftId } })).status).toBe('COMPLETED');
    expect((await prisma.taskAssignment.findUniqueOrThrow({ where: { id: cancelledId } })).status).toBe('CANCELLED');
    expect((await prisma.taskAssignment.findUniqueOrThrow({ where: { id: futureId } })).status).toBe('SCHEDULED');
    expect(await prisma.taskCompletionRecord.count({ where: { assignmentId: secondShiftId, userId: outletId } })).toBe(1);
    await completeEndedServiceShifts();
    expect(await prisma.taskCompletionRecord.count({ where: { assignmentId: secondShiftId, userId: outletId } })).toBe(1);
    expect(await prisma.order.count({ where: { shopId } })).toBe(3);
    expect(await prisma.inventoryTransaction.count({ where: { itemId: stockId, type: 'SALE_USAGE' } })).toBe(3);
  });

  it('accepts Outlet photo evidence and requires it before checklist completion', async () => {
    const taskId = await makeTask(outletId, -60_000, 120_000, 'CHECKLIST');
    await prisma.taskAssignment.update({ where: { id: taskId }, data: { photoAllowed: true, photoRequired: true, requiredPhotoCount: 1 } });
    const check = await prisma.taskChecklist.create({ data: { assignmentId: taskId, label: 'Clean cart' } });
    const completion = { checklistIds: [check.id] };
    expect((await post('OUTLET', `/api/tasks/${shopId}/${taskId}/complete`, completion)).body.error.code).toBe('PHOTO_REQUIRED');
    const { agent, csrf } = clients.get('OUTLET')!;
    const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/nb8AAAAASUVORK5CYII=', 'base64');
    const uploaded = await agent.post(`/api/operations/${shopId}/tasks/${taskId}/photo`).set('X-CSRF-Token', csrf).attach('photos', picture, { filename: 'evidence.png', contentType: 'image/png' });
    expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(201);
    expect(uploaded.body.data.evidenceCount).toBe(1);
    const evidence = await prisma.taskPhotoEvidence.findFirstOrThrow({ where: { assignmentId: taskId, userId: outletId } });
    expect((await post('OUTLET', `/api/tasks/${shopId}/${taskId}/complete`, completion)).status).toBe(200);
    await (await import('node:fs/promises')).unlink(evidence.storagePath);
    const late = await agent.post(`/api/operations/${shopId}/tasks/${taskId}/photo`).set('X-CSRF-Token', csrf).attach('photos', picture, { filename: 'late.png', contentType: 'image/png' });
    expect(late.status).toBe(409);
  });

  it('keeps Outlet checklist and stock task capabilities but disables overdue work', async () => {
    const checklist = await makeTask(outletId, -60_000, 60_000, 'CHECKLIST');
    const item = await prisma.taskChecklist.create({ data: { assignmentId: checklist, label: 'Clean counter' } });
    const completed = await post('OUTLET', `/api/tasks/${shopId}/${checklist}/complete`, { checklistIds: [item.id] });
    expect(completed.status, JSON.stringify(completed.body)).toBe(200);
    const stock = await makeTask(outletId, -60_000, 60_000, 'STOCK_CHECK');
    const count = await post('OUTLET', `/api/operations/${shopId}/tasks/${stock}/stock-check`, { counts: [{ name: 'Tea leaves', unit: 'kg', quantity: '8' }], remainingFood: [] });
    expect(count.status, JSON.stringify(count.body)).toBe(201);
    expect((await prisma.taskAssignment.findUniqueOrThrow({ where: { id: stock } })).status).toBe('COMPLETED');
    const old = await makeTask(outletId, -120_000, -60_000, 'CHECKLIST');
    expect((await post('OUTLET', `/api/tasks/${shopId}/${old}/complete`, {})).status).toBe(409);
  });
});
