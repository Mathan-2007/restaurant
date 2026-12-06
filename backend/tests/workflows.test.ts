import { createServer } from 'node:http';
import { Server as SocketServer } from 'socket.io';
import { io as connectSocket } from 'socket.io-client';
import { initializeSockets, publishShopEvent } from '../src/sockets/index.js';
import { once } from 'node:events';
import { generateRecurringTasks } from '../src/jobs/recurringTasks.js';
import { processPrintQueue } from '../src/jobs/printWorker.js';
import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { prisma } from '../src/config/database.js';
import { allowsBranchPermission } from '../src/middleware/auth.js';

const database = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL);
const isolatedDatabase = process.env.NODE_ENV === 'test' && database && /_test$/.test(database.pathname);
const password = 'RestaurantOS-Fixture-2026';
const tag = randomUUID().slice(0, 8);

describe.skipIf(!isolatedDatabase)('restaurant service and settlement', () => {
  let shopId: string;
  let menuItemId: string;
  let tableId: string;
  const accounts = new Map<string, { agent: ReturnType<typeof request.agent>; csrf: string; cookie: string }>();

  beforeAll(async () => {
    const shop = await prisma.shop.create({ data: { code: `TEST-${tag}`, name: 'Workflow test branch', isOpen: true, settings: { create: { upiId: `fixture-${tag}@restauranttest`, upiMerchantName: 'RestaurantOS Browser Fixture' } } } });
    shopId = shop.id;
    tableId = (await prisma.restaurantTable.create({ data: { shopId, number: 'T1', capacity: 4 } })).id;
    const category = await prisma.menuCategory.create({ data: { shopId, name: 'Mains' } });
    menuItemId = (await prisma.menuItem.create({ data: { categoryId: category.id, name: 'Test dinner', price: '10.50' } })).id;
    const passwordHash = await argon2.hash(password);
    for (const name of ['ADMIN', 'CASHIER', 'WAITER', 'MANAGER', 'KITCHEN_STAFF'] as const) {
      const role = await prisma.role.upsert({ where: { name }, create: { name }, update: {} });
      const email = `${name.toLowerCase()}-${tag}@restaurant.test`;
      const user = await prisma.user.create({ data: { email, fullName: name, passwordHash, roleId: role.id } });
      if (name === 'MANAGER') await prisma.managerShopAssignment.create({ data: { shopId, userId: user.id } });
      else if (name !== 'ADMIN') await prisma.employeeShopAssignment.create({ data: { shopId, userId: user.id } });
      if (name === 'WAITER' || name === 'CASHIER') {
        const now = new Date();
        await prisma.taskAssignment.create({ data: {
          shopId, title: 'Test order-taking window', operationalType: 'ORDER_TAKING',
          scheduledStart: new Date(now.getTime() - 60 * 60 * 1000),
          scheduledEnd: new Date(now.getTime() + 60 * 60 * 1000),
          members: { create: { userId: user.id } },
        } });
      }
      const agent = request.agent(app);
      const login = await agent.post('/api/auth/login').send({ email, password });
      expect(login.status, JSON.stringify(login.body)).toBe(200);
      const me = await agent.get('/api/auth/me');
      expect(me.body.data.role).toBe(name);
      expect(me.body.data.csrfToken).toBe(login.body.data.csrfToken);
      accounts.set(name, { agent, csrf: me.body.data.csrfToken, cookie: String(login.headers['set-cookie'][0]).split(';')[0] });
    }
  }, 20000);

  function post(role: string, path: string, body: object = {}, key?: string) {
    const { agent, csrf } = accounts.get(role)!;
    const call = agent.post(path).set('X-CSRF-Token', csrf);
    if (key) call.set('Idempotency-Key', key);
    return call.send(body);
  }

  async function prepare(orderId: string) {
    const ticket = await prisma.kitchenTicket.findFirstOrThrow({ where: { orderId }, orderBy: { revisionNumber: 'desc' } });
    for (const status of ['ACCEPTED', 'PREPARING', 'READY']) {
      const next = await post('KITCHEN_STAFF', `/api/kitchen/${shopId}/tickets/${ticket.id}/status`, { status });
      expect(next.status, JSON.stringify(next.body)).toBe(200);
    }
  }

  it('records a dine-in order from service through collection and table cleaning', async () => {
    const created = await post('WAITER', `/api/orders/${shopId}`, { type: 'DINE_IN', tableId, items: [{ menuItemId, quantity: 2 }] }, randomUUID());
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const { id, total } = created.body.data;
    await prepare(id);
    expect((await post('WAITER', `/api/orders/${shopId}/${id}/status`, { status: 'SERVED' })).status).toBe(200);
    expect((await post('WAITER', `/api/payments/${shopId}/${id}/request`)).status).toBe(200);
    const base = `/api/payments/${shopId}/${id}`;
    const invoice = await post('CASHIER', `${base}/invoice`);
    expect(invoice.status, JSON.stringify(invoice.body)).toBe(200);
    const paid = await post('CASHIER', `${base}/pay`, { methodCode: 'CASH', receivedAmount: total }, randomUUID());
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect(paid.body.data.invoice.id).toBe(invoice.body.data.id);
    expect((await prisma.restaurantTable.findUniqueOrThrow({ where: { id: tableId } })).status).toBe('CLEANING');
    expect((await post('WAITER', `/api/orders/${shopId}/tables/${tableId}/cleaned`)).status).toBe(200);
  });

  it('creates table-free dine-in visits and permits independent visits to share a seating reference', async () => {
    const first = await post('WAITER', `/api/orders/${shopId}`, {
      type: 'DINE_IN', seatingReference: 'Patio 4', customerName: 'Alex Guest', customerPhone: '5551234567',
      items: [{ menuItemId, quantity: 1 }],
    }, randomUUID());
    const second = await post('WAITER', `/api/orders/${shopId}`, {
      type: 'DINE_IN', seatingReference: 'Patio 4', customerName: 'Sam Guest', customerPhone: '5557654321',
      items: [{ menuItemId, quantity: 1 }],
    }, randomUUID());
    for (const response of [first, second]) expect(response.status, JSON.stringify(response.body)).toBe(201);
    expect(first.body.data.id).not.toBe(second.body.data.id);
    expect(first.body.data.tableSessionId).toBe(null);
    expect(first.body.data.seatingReference).toBe('Patio 4');
  });

  it('creates idempotent customer visits, links multiple orders, and keeps partial-payment visits ongoing', async () => {
    const visitKey = randomUUID();
    const visitBody = { type: 'DINE_IN', customerName: 'Repeat Guest', customerPhone: '5552468101', seatingReference: 'Window side' };
    const firstVisit = await post('WAITER', `/api/orders/${shopId}/visits`, visitBody, visitKey);
    const retriedVisit = await post('WAITER', `/api/orders/${shopId}/visits`, visitBody, visitKey);
    expect(firstVisit.status, JSON.stringify(firstVisit.body)).toBe(201);
    expect(retriedVisit.status, JSON.stringify(retriedVisit.body)).toBe(200);
    expect(retriedVisit.body.data.id).toBe(firstVisit.body.data.id);

    const secondVisit = await post('WAITER', `/api/orders/${shopId}/visits`, visitBody, randomUUID());
    expect(secondVisit.status, JSON.stringify(secondVisit.body)).toBe(201);
    expect(secondVisit.body.data.id).not.toBe(firstVisit.body.data.id);

    const orderBody = { type: 'DINE_IN', visitId: firstVisit.body.data.id, items: [{ menuItemId, quantity: 1 }] };
    const firstOrder = await post('WAITER', `/api/orders/${shopId}`, orderBody, randomUUID());
    const secondOrder = await post('WAITER', `/api/orders/${shopId}`, orderBody, randomUUID());
    for (const response of [firstOrder, secondOrder]) expect(response.status, JSON.stringify(response.body)).toBe(201);
    expect(firstOrder.body.data.visitId).toBe(firstVisit.body.data.id);
    expect(firstOrder.body.data.customerName).toBe('Repeat Guest');
    expect(firstOrder.body.data.seatingReference).toBe('Window side');

    const waiter = accounts.get('WAITER')!.agent;
    const workspace = await waiter.get(`/api/orders/${shopId}/visits/${firstVisit.body.data.id}`);
    expect(workspace.status).toBe(200);
    expect(workspace.body.data.orders).toHaveLength(2);
    expect(workspace.body.data.status).toBe('ONGOING');
    const search = await waiter.get(`/api/orders/${shopId}/visits?search=${encodeURIComponent(secondVisit.body.data.visitNumber)}`);
    expect(search.body.data.items.map((row: { id: string }) => row.id)).toContain(secondVisit.body.data.id);
    expect((await waiter.get('/api/orders/not-a-shop/visits')).status).toBe(403);

    const takeawayVisit = await post('CASHIER', `/api/orders/${shopId}/visits`, {
      type: 'TAKEAWAY', customerName: 'Partial Guest', customerPhone: '5550001122',
    }, randomUUID());
    expect(takeawayVisit.status, JSON.stringify(takeawayVisit.body)).toBe(201);
    const takeaway = await post('CASHIER', `/api/orders/${shopId}`, {
      type: 'TAKEAWAY', visitId: takeawayVisit.body.data.id, items: [{ menuItemId, quantity: 1 }],
    }, randomUUID());
    expect(takeaway.status, JSON.stringify(takeaway.body)).toBe(201);
    const partial = await post('CASHIER', `/api/payments/${shopId}/${takeaway.body.data.id}/pay`, {
      methodCode: 'UPI', amount: '1.00', reference: `VISIT-${tag}`, manualConfirmed: true,
    }, randomUUID());
    expect(partial.status, JSON.stringify(partial.body)).toBe(200);
    const partialWorkspace = await accounts.get('CASHIER')!.agent.get(`/api/orders/${shopId}/visits/${takeawayVisit.body.data.id}`);
    expect(partialWorkspace.body.data.status).toBe('ONGOING');
    expect(partialWorkspace.body.data.paidAmount).toBe('1');
    expect(partialWorkspace.body.data.outstandingAmount).toBe('9.5');
  });

  it('allows a cashier to revise only their own unpaid takeaway order', async () => {
    const visit = await post('CASHIER', `/api/orders/${shopId}/visits`, {
      type: 'TAKEAWAY', customerName: 'Takeaway Revision Guest', customerPhone: '5552468112',
    }, randomUUID());
    expect(visit.status, JSON.stringify(visit.body)).toBe(201);
    const created = await post('CASHIER', `/api/orders/${shopId}`, {
      type: 'TAKEAWAY', visitId: visit.body.data.id, items: [{ menuItemId, quantity: 1 }],
    }, randomUUID());
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const cashier = accounts.get('CASHIER')!;
    const revised = await cashier.agent.patch(`/api/orders/${shopId}/${created.body.data.id}`)
      .set('X-CSRF-Token', cashier.csrf).set('Idempotency-Key', randomUUID()).send({
        version: created.body.data.version, reason: 'Customer added another portion',
        items: [{ id: created.body.data.items[0].id, menuItemId, quantity: 2 }],
      });
    expect(revised.status, JSON.stringify(revised.body)).toBe(200);
    expect(revised.body.data.items[0].quantity).toBe(2);
    expect(revised.body.data.status).toBe('AWAITING_PAYMENT');
    const waiter = accounts.get('WAITER')!;
    const denied = await waiter.agent.patch(`/api/orders/${shopId}/${created.body.data.id}`)
      .set('X-CSRF-Token', waiter.csrf).set('Idempotency-Key', randomUUID()).send({
        version: revised.body.data.version, reason: 'Try to edit another employee order',
        items: [{ id: revised.body.data.items[0].id, menuItemId, quantity: 3 }],
      });
    expect(denied.status).toBe(403);
  });

  it('requires an active server-time ORDER_TAKING assignment for every new order', async () => {
    const waiterRole = await prisma.role.findUniqueOrThrow({ where: { name: 'WAITER' } });
    const passwordHash = await argon2.hash(password);
    async function makeWaiter(emailPrefix: string, scheduledStart: Date, scheduledEnd: Date) {
      const user = await prisma.user.create({ data: { email: `${emailPrefix}-${tag}@restaurant.test`, fullName: emailPrefix, passwordHash, roleId: waiterRole.id } });
      await prisma.employeeShopAssignment.create({ data: { shopId, userId: user.id } });
      if (scheduledEnd.getTime() !== 0) {
        await prisma.taskAssignment.create({ data: {
          shopId, title: emailPrefix, operationalType: 'ORDER_TAKING', scheduledStart, scheduledEnd,
          members: { create: { userId: user.id } },
        } });
      }
      const agent = request.agent(app);
      const login = await agent.post('/api/auth/login').send({ email: user.email, password });
      expect(login.status).toBe(200);
      const csrf = login.body.data.csrfToken as string;
      const response = await agent.post(`/api/orders/${shopId}`).set('X-CSRF-Token', csrf).set('Idempotency-Key', randomUUID()).send({
        type: 'DINE_IN', items: [{ menuItemId, quantity: 1 }], clientTime: '2099-01-01T00:00:00.000Z',
      });
      await prisma.employeeShopAssignment.delete({ where: { userId_shopId: { userId: user.id, shopId } } });
      return response;
    }

    const absent = await makeWaiter('unassigned-order-taker', new Date(0), new Date(0));
    const futureStart = new Date(Date.now() + 60_000);
    const beforeWindow = await makeWaiter('future-order-taker', futureStart, new Date(Date.now() + 3_600_000));
    const afterWindow = await makeWaiter('expired-order-taker', new Date(Date.now() - 3_600_000), new Date(Date.now() - 60_000));
    for (const response of [absent, beforeWindow, afterWindow]) {
      expect(response.status, JSON.stringify(response.body)).toBe(403);
      expect(response.body.error.code).toBe('ORDER_TAKING_TASK_REQUIRED');
    }
  });

  it('releases a takeaway only after split collection, handles retries and reconciles partial and full refunds', async () => {
    const visit = await post('CASHIER', `/api/orders/${shopId}/visits`, { type: 'TAKEAWAY', customerName: 'Split Tender Guest', customerPhone: `555${Date.now().toString().slice(-8)}` }, randomUUID());
    expect(visit.status, JSON.stringify(visit.body)).toBe(201);
    const created = await post('CASHIER', `/api/orders/${shopId}`, { type: 'TAKEAWAY', visitId: visit.body.data.id, items: [{ menuItemId, quantity: 1 }] }, randomUUID());
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const { id, total, status } = created.body.data;
    expect(status).toBe('AWAITING_PAYMENT');
    expect(await prisma.kitchenTicket.count({ where: { orderId: id } })).toBe(0);
    const half = new (await import('@prisma/client')).Prisma.Decimal(total).div(2).toFixed(2);
    const path = `/api/payments/${shopId}/${id}/pay`;
    const body = { methodCode: 'SPLIT', splitPayments: [{ methodCode: 'CASH', amount: half }, { methodCode: 'UPI', amount: half, reference: `fixture-upi-${tag}` }] };
    const key = randomUUID();
    const [first, retry] = await Promise.all([post('CASHIER', path, body, key), post('CASHIER', path, body, key)]);
    for (const response of [first, retry]) expect(response.status, JSON.stringify(response.body)).toBe(200);
    const payment = first.body.data.payment;
    expect(payment.verification).toBe('MANUAL');
    expect(retry.body.data.payment.id).toBe(payment.id);
    expect(await prisma.splitPayment.count({ where: { paymentId: payment.id } })).toBe(2);
    expect(await prisma.kitchenTicket.count({ where: { orderId: id } })).toBe(1);
    expect((await prisma.order.findUniqueOrThrow({ where: { id } })).status).toBe('SUBMITTED');
    expect((await accounts.get('CASHIER')!.agent.get(`/api/orders/${shopId}/visits/${visit.body.data.id}`)).body.data.status).toBe('ONGOING');
    await prepare(id);
    expect((await prisma.order.findUniqueOrThrow({ where: { id } })).status).toBe('READY');
    expect((await accounts.get('CASHIER')!.agent.get(`/api/orders/${shopId}/visits/${visit.body.data.id}`)).body.data.status).toBe('ONGOING');
    expect((await post('CASHIER', `/api/orders/${shopId}/${id}/status`, { status: 'COMPLETED' })).status).toBe(200);
    expect((await accounts.get('CASHIER')!.agent.get(`/api/orders/${shopId}/visits/${visit.body.data.id}`)).body.data.status).toBe('COMPLETED');
    const refunds = `/api/operations/${shopId}/refunds`;
    for (const [payoutMethod, expected] of [['CASH', 'PARTIALLY_REFUNDED'], ['UPI', 'REFUNDED']]) {
      const submitted = await post('CASHIER', `${refunds}/${payment.id}/request`, { amount: half, reason: 'Fixture customer refund' }, randomUUID());
      expect(submitted.status, JSON.stringify(submitted.body)).toBe(201);
      const reviewed = await post('MANAGER', `${refunds}/${submitted.body.data.id}/approve`, { decision: 'APPROVED', payoutMethod, reason: 'Fixture refund reviewed', payoutReference: payoutMethod === 'UPI' ? 'fixture-return' : undefined });
      expect(reviewed.status, JSON.stringify(reviewed.body)).toBe(200);
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe(expected);
    }
  }, 15000);

  it('opens the branch reports and administrator dashboard with actual aggregates', async () => {
    const manager = accounts.get('MANAGER')!.agent;
    expect((await manager.get(`/api/reports/${shopId}/sales`)).status).toBe(200);
    const admin = accounts.get('ADMIN')!.agent;
    const dashboard = await admin.get(`/api/admin/dashboard?branchIds=${shopId}`);
    expect(dashboard.status, JSON.stringify(dashboard.body)).toBe(200);
    expect(dashboard.body.data.series).toEqual(expect.any(Array));
    expect(dashboard.body.data.sales.netProfit).toBe(null);
  });

  it('tracks a branch notification separately for each employee', async () => {
    const path = `/api/notifications/${shopId}`;
    const created = await post('MANAGER', path, { type: 'TEST', title: 'Service briefing', body: 'Meeting before opening' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.data.id;
    expect((await post('WAITER', `${path}/${id}/read`)).status).toBe(200);
    const waiter = await accounts.get('WAITER')!.agent.get(`${path}?type=TEST`);
    const cashier = await accounts.get('CASHIER')!.agent.get(`${path}?type=TEST`);
    expect(waiter.body.data.items.find((row: { id: string }) => row.id === id).read).toBe(true);
    expect(cashier.body.data.items.find((row: { id: string }) => row.id === id).read).toBe(false);
    expect((await post('CASHIER', `${path}/read-all`)).status).toBe(200);
    const unread = await accounts.get('CASHIER')!.agent.get(`${path}?type=TEST&unread=true`);
    expect(unread.body.data.items).toEqual([]);
  });

  it('keeps stock and transaction balances consistent under concurrent updates', async () => {
    const category = await prisma.inventoryCategory.create({ data: { shopId, name: 'Ingredients' } });
    const stock = await prisma.inventoryItem.create({ data: { shopId, categoryId: category.id, name: 'Rice', unit: 'KG', quantity: '1.000', minimum: '0.010' } });
    const url = `/api/inventory/${shopId}/items/${stock.id}/adjust`;
    const operations = await Promise.all([
      post('MANAGER', url, { quantity: '0.250', type: 'ADDITION' }),
      post('MANAGER', url, { quantity: '0.125', type: 'USAGE' }),
    ]);
    for (const response of operations) expect(response.status, JSON.stringify(response.body)).toBe(200);
    const item = await prisma.inventoryItem.findUniqueOrThrow({ where: { id: stock.id }, include: { transactions: true } });
    expect(item.quantity.toFixed(3)).toBe('1.125');
    expect(item.transactions).toHaveLength(2);
  });

  it('completes a collaborative assignment only after both members record their work', async () => {
    const members = await Promise.all(['WAITER', 'CASHIER'].map(async (role) => (await accounts.get(role)!.agent.get('/api/auth/me')).body.data.id));
    const task = await post('MANAGER', `/api/tasks/${shopId}`, {
      title: 'Prepare the dining room', scheduledStart: new Date().toISOString(),
      scheduledEnd: new Date(Date.now() + 4 * 60_000).toISOString(), completionMode: 'COLLABORATIVE',
      memberIds: members, checklist: [{ label: 'Clean surfaces', isRequired: true }],
    });
    expect(task.status, JSON.stringify(task.body)).toBe(201);
    const taskId = task.body.data.id;
    const checklist = await prisma.taskChecklist.findFirstOrThrow({ where: { assignmentId: taskId } });
    const path = `/api/tasks/${shopId}/${taskId}/complete`;
    expect((await post('WAITER', path, { checklistIds: [checklist.id] })).body.data.status).toBe('IN_PROGRESS');
    expect((await post('CASHIER', path, { checklistIds: [checklist.id] })).body.data.status).toBe('COMPLETED');
    expect(await prisma.taskCompletionRecord.count({ where: { assignmentId: taskId } })).toBe(2);
  });

  it('lets an authorized manager reopen an overdue task with an audited future deadline', async () => {
    const start = new Date(Date.now() - 60 * 60_000);
    const end = new Date(Date.now() - 10 * 60_000);
    const task = await post('MANAGER', `/api/tasks/${shopId}`, {
      title: 'Reopen overdue service task', scheduledStart: start.toISOString(), scheduledEnd: end.toISOString(), memberIds: [(await accounts.get('WAITER')!.agent.get('/api/auth/me')).body.data.id],
    });
    expect(task.status, JSON.stringify(task.body)).toBe(201);
    const taskId = task.body.data.id;
    const path = `/api/tasks/${shopId}/${taskId}`;
    const lateCompletion = await post('WAITER', `${path}/complete`);
    expect(lateCompletion.status).toBe(409);
    expect(lateCompletion.body.error.code).toBe('TASK_DEADLINE_PASSED');

    const reason = 'Allow the late sanitation task to be finished';
    const scheduledEnd = new Date(Date.now() + 30 * 60_000);
    const reopened = await post('MANAGER', `${path}/reopen`, { scheduledEnd: scheduledEnd.toISOString(), reason });
    expect(reopened.status, JSON.stringify(reopened.body)).toBe(200);
    expect(reopened.body.data.status).toBe('AVAILABLE');
    expect(new Date(reopened.body.data.scheduledEnd).getTime()).toBe(scheduledEnd.getTime());
    const auditRow = await prisma.auditLog.findFirstOrThrow({ where: { shopId, action: 'TASK_REOPENED', resourceId: taskId } });
    expect(auditRow.reason).toBe(reason);
    expect(auditRow.beforeJson).toMatchObject({ scheduledEnd: end.toISOString() });
    expect(auditRow.afterJson).toMatchObject({ scheduledEnd: scheduledEnd.toISOString() });

    const closedAgain = await post('MANAGER', `${path}/reopen`, { scheduledEnd: new Date(Date.now() + 60 * 60_000).toISOString(), reason });
    expect(closedAgain.status).toBe(409);
    expect(closedAgain.body.error.code).toBe('TASK_REOPEN_STATE');
    const otherBranch = await prisma.shop.create({ data: { code: `OTHER-${tag}`, name: 'Unassigned branch' } });
    const crossBranch = await post('MANAGER', `/api/tasks/${otherBranch.id}/${taskId}/reopen`, { scheduledEnd: new Date(Date.now() + 60 * 60_000).toISOString(), reason });
    expect(crossBranch.status).toBe(403);
  });

  it('creates independent copies by role and records a manager review for only the submitted copy', async () => {
    const base = `/api/tasks/${shopId}`;
    const start = new Date(Date.now() - 1000).toISOString();
    const end = new Date(Date.now() + 4 * 60_000).toISOString();
    const title = 'Independent closing checks';
    const created = await post('MANAGER', base, { title, scheduledStart: start, scheduledEnd: end, completionMode: 'INDIVIDUAL_COPIES', memberRoles: ['WAITER', 'CASHIER'], approvalRequired: true });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.data.createdCount).toBe(2);
    const copies = await prisma.taskAssignment.findMany({ where: { shopId, title }, include: { members: { include: { user: { include: { role: true } } } } } });
    const waiter = copies.find(({ members }) => members[0].user.role.name === 'WAITER')!;
    const cashier = copies.find(({ members }) => members[0].user.role.name === 'CASHIER')!;
    expect(copies.map(({ members }) => members.length)).toEqual([1, 1]);
    expect((await post('WAITER', `${base}/${waiter.id}/complete`)).body.data.status).toBe('AWAITING_APPROVAL');
    expect((await post('MANAGER', `${base}/${waiter.id}/approve`, { decision: 'APPROVE' })).body.data.status).toBe('COMPLETED');
    expect((await prisma.taskAssignment.findUniqueOrThrow({ where: { id: cashier.id } })).status).toBe('SCHEDULED');
    expect((await post('CASHIER', `${base}/${cashier.id}/complete`)).body.data.status).toBe('AWAITING_APPROVAL');
    const reason = 'Closing checklist needs a second inspection';
    expect((await post('MANAGER', `${base}/${cashier.id}/approve`, { decision: 'REJECT', reason })).body.data.status).toBe('REJECTED');
    const review = await prisma.auditLog.findFirstOrThrow({ where: { shopId, action: 'TASK_REJECTED', resourceId: cashier.id } });
    expect(review.reason).toBe(reason);
  });

  it('edits a template, schedules current branch staff, then stops generation when archived', async () => {
    const { agent, csrf } = accounts.get('MANAGER')!;
    const base = `/api/tasks/${shopId}/templates`;
    const description = 'Please follow the opening procedure and check the equipment. '.repeat(9).trim();
    const checklist = [{ label: 'A detailed checklist label '.repeat(8).slice(0, 197).trim(), isRequired: false }];
    const created = await post('MANAGER', base, { title: 'Opening equipment checklist', recurrence: 'CUSTOM', description, checklist });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.data.description).toBe(description);
    const templateId = created.body.data.id;
    const edited = await agent.patch(`${base}/${templateId}`).set('X-CSRF-Token', csrf).send({ title: 'Updated equipment checklist', photoRequired: true });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.data.checklists[0].label).toBe(checklist[0].label);
    expect(edited.body.data.requiredPhotoCount).toBe(1);
    const now = new Date();
    const startsAt = new Date(now.getTime() - 1000).toISOString();
    const endsAt = new Date(now.getTime() + 3600000).toISOString();
    const scheduled = await post('MANAGER', `${base}/${templateId}/schedule`, { startsAt, endsAt, recurrenceRule: 'EVERY_DAYS:3', allEmployees: true });
    expect(scheduled.status, JSON.stringify(scheduled.body)).toBe(201);
    expect(scheduled.body.data.memberIds).toHaveLength(3);
    expect((await post('MANAGER', `${base}/${templateId}/archive`)).status).toBe(200);
    expect((await agent.get(`${base}?archived=true`)).body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: templateId, active: false })]));
    expect((await post('MANAGER', `${base}/${templateId}/restore`)).status).toBe(200);
    await generateRecurringTasks(now);
    expect(await prisma.taskAssignment.count({ where: { shopId, occurrenceKey: `${scheduled.body.data.id}:${startsAt}` } })).toBe(0);
  });


  it('advances an assigned recurring schedule once under concurrent generation', async () => {
    const now = new Date();
    const start = new Date(now.getTime() - 5000);
    const member = (await accounts.get('WAITER')!.agent.get('/api/auth/me')).body.data.id;
    const template = await prisma.taskTemplate.create({ data: { shopId, title: 'Daily opening', recurrence: 'DAILY' } });
    const response = await post('MANAGER', `/api/tasks/${shopId}/templates/${template.id}/schedule`, {
      startsAt: start.toISOString(), endsAt: new Date(now.getTime() + 3600000).toISOString(), memberIds: [member],
    });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    const id = response.body.data.id;
    await Promise.all([generateRecurringTasks(now), generateRecurringTasks(now)]);
    const occurrence = await prisma.taskAssignment.findUniqueOrThrow({ where: { occurrenceKey: `${id}:${start.toISOString()}` }, include: { members: true } });
    expect(occurrence.members.map((row) => row.userId)).toEqual([member]);
    const schedule = await prisma.taskSchedule.findUniqueOrThrow({ where: { id } });
    expect(schedule.nextOccurrenceAt?.getTime()).toBe(start.getTime() + 86400000);
  });

  it('records a simulator acknowledgment separately from physical printing', async () => {
    const bridge = createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk.toString();
      const job = JSON.parse(body);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ jobId: job.jobId, simulated: true, delivered: false }));
    }).listen(0, '127.0.0.1');
    await once(bridge, 'listening');
    try {
      const address = bridge.address();
      if (!address || typeof address === 'string') throw new Error('Local print simulator did not start');
      const printer = await prisma.printer.create({ data: { shopId, name: 'Fixture thermal printer', type: 'BRIDGE', bridgeUrl: `http://127.0.0.1:${address.port}` } });
      const ticket = await prisma.kitchenTicket.findFirstOrThrow({ where: { shopId } });
      const job = await prisma.printJob.create({ data: { shopId, printerId: printer.id, ticketId: ticket.id, payload: 'Fixture kitchen ticket' } });
      await processPrintQueue();
      const result = await prisma.printJob.findUniqueOrThrow({ where: { id: job.id } });
      expect(result.status).toBe('SIMULATED');
      expect(result.deliveredAt).toBeNull();
    } finally {
      await new Promise<void>((resolve) => bridge.close(() => resolve()));
    }
  });

  it('defaults missing permission records to explicit role capabilities', async () => {
    await prisma.permission.deleteMany({ where: { roleName: 'WAITER', module: 'ORDERS', action: 'CREATE' } });
    expect(await allowsBranchPermission('WAITER', { module: 'ORDERS', action: 'CREATE' })).toBe(true);
    expect(await allowsBranchPermission('WAITER', { module: 'MENU', action: 'CREATE' })).toBe(false);
    await prisma.permission.upsert({
      where: { roleName_module_action: { roleName: 'WAITER', module: 'ORDERS', action: 'CREATE' } },
      update: { allowed: true, enforced: true },
      create: { roleName: 'WAITER', module: 'ORDERS', action: 'CREATE', allowed: true, enforced: true },
    });
  });

  it('denies disabled permission records and unknown actions', async () => {
    await prisma.permission.upsert({
      where: { roleName_module_action: { roleName: 'MANAGER', module: 'ORDERS', action: 'VIEW' } },
      update: { allowed: true, enforced: false },
      create: { roleName: 'MANAGER', module: 'ORDERS', action: 'VIEW', allowed: true, enforced: false },
    });
    expect(await allowsBranchPermission('MANAGER', { module: 'ORDERS', action: 'VIEW' })).toBe(false);
    expect(await allowsBranchPermission('WAITER', { module: 'ORDERS', action: 'IMPERSONATE' })).toBe(false);
    expect(await allowsBranchPermission('WAITER', { module: 'UNKNOWN', action: 'VIEW' })).toBe(false);
    await prisma.permission.update({
      where: { roleName_module_action: { roleName: 'MANAGER', module: 'ORDERS', action: 'VIEW' } },
      data: { allowed: true, enforced: true },
    });
  });

  it('does not grant employee privilege escalation and preserves admin global privileges', async () => {
    expect(await allowsBranchPermission('KITCHEN_STAFF', { module: 'MENU', action: 'CREATE' })).toBe(false);
    expect(await allowsBranchPermission('KITCHEN_STAFF', { module: 'USERS', action: 'DELETE' })).toBe(false);
    expect(await allowsBranchPermission('ADMIN', { module: 'SHOPS', action: 'DELETE' })).toBe(true);
  });

  it('applies an explicit permission restriction within the existing role policy', async () => {
    const body = { roleName: 'MANAGER', module: 'reports', action: 'VIEW', reason: 'Temporarily suspend report access for verification' };
    const { agent, csrf } = accounts.get('ADMIN')!;
    const set = (allowed: boolean) => agent.put('/api/admin/permissions').set('X-CSRF-Token', csrf).send({ ...body, allowed });
    expect((await set(false)).status).toBe(200);
    try {
      const result = await accounts.get('MANAGER')!.agent.get(`/api/reports/${shopId}/sales`);
      expect(result.status).toBe(403);
    } finally {
      expect((await set(true)).status).toBe(200);
    }
  });


  it('preserves prices and tax when a waiter revises a ticket and prepares its items', async () => {
    const category = await prisma.menuCategory.findFirstOrThrow({ where: { shopId } });
    const removed = await prisma.menuItem.create({ data: { categoryId: category.id, name: 'Fixture dessert', price: '4.00' } });
    const added = await prisma.menuItem.create({ data: { categoryId: category.id, name: 'Fixture drink', price: '3.00' } });
    await prisma.shopSettings.update({ where: { shopId }, data: { taxPercent: '5.00' } });
    const created = await post('WAITER', `/api/orders/${shopId}`, {
      type: 'DINE_IN', tableId, items: [{ menuItemId, quantity: 1 }, { menuItemId: removed.id, quantity: 1 }],
    }, randomUUID());
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const order = created.body.data;
    const firstTicketId = order.kitchenTickets[0].id;
    await prisma.menuItem.update({ where: { id: menuItemId }, data: { price: '12.25' } });
    await prisma.shopSettings.update({ where: { shopId }, data: { taxPercent: '10.00' } });
    const { agent, csrf } = accounts.get('WAITER')!;
    const editKey = randomUUID();
    const editBody = {
      version: order.version, reason: 'Guest updated the meal',
      items: [{ id: order.items.find((line: { menuItemId: string }) => line.menuItemId === menuItemId).id, menuItemId, quantity: 2, instructions: 'No garnish' }, { menuItemId: added.id, quantity: 1 }],
    };
    const revision = await agent.patch(`/api/orders/${shopId}/${order.id}`).set('X-CSRF-Token', csrf).set('Idempotency-Key', editKey).send(editBody);
    expect(revision.status, JSON.stringify(revision.body)).toBe(200);
    expect(revision.body.data.subtotal).toBe('24');
    expect(revision.body.data.tax).toBe('1.2');
    const replayedRevision = await agent.patch(`/api/orders/${shopId}/${order.id}`).set('X-CSRF-Token', csrf).set('Idempotency-Key', editKey).send(editBody);
    expect(replayedRevision.status, JSON.stringify(replayedRevision.body)).toBe(200);
    expect(replayedRevision.body.data.version).toBe(revision.body.data.version);
    expect(await prisma.orderRevision.count({ where: { orderId: order.id } })).toBe(1);
    const mismatchedReplay = await agent.patch(`/api/orders/${shopId}/${order.id}`).set('X-CSRF-Token', csrf).set('Idempotency-Key', editKey).send({ ...editBody, reason: 'Different edit' });
    expect(mismatchedReplay.status).toBe(409);
    const revisedTicket = await prisma.kitchenTicket.findFirstOrThrow({ where: { orderId: order.id, revisionNumber: 2 }, include: { items: true } });
    expect(revisedTicket.items.map(({ changeType }) => changeType).sort()).toEqual(['ADDED', 'CHANGED', 'REMOVED']);
    const revisionEvents = await prisma.outboxEvent.findMany({ where: { type: 'order.revised' }, orderBy: { createdAt: 'desc' }, take: 20 });
    const revisionEvent = revisionEvents.find((event) => (event.payload as { ticketId?: string }).ticketId === revisedTicket.id);
    expect(revisionEvent?.payload).toMatchObject({ shopId, orderId: order.id, ticketId: revisedTicket.id, revisionNumber: 2, edited: true });
    const staleAccept = await post('KITCHEN_STAFF', `/api/kitchen/${shopId}/tickets/${firstTicketId}/status`, { status: 'ACCEPTED' });
    expect(staleAccept.status).toBe(409);
    expect(staleAccept.body.error.code).toBe('TICKET_OUTDATED');
    const base = `/api/kitchen/${shopId}/tickets/${revisedTicket.id}`;
    expect((await post('KITCHEN_STAFF', `${base}/status`, { status: 'ACCEPTED' })).status).toBe(200);
    expect((await post('KITCHEN_STAFF', `${base}/status`, { status: 'PREPARING' })).status).toBe(200);
    const candidates = revisedTicket.items.filter(({ changeType }) => changeType !== 'REMOVED');
    expect((await post('KITCHEN_STAFF', `${base}/items/${candidates[0].id}/ready`)).status).toBe(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('PARTIALLY_READY');
    expect((await post('KITCHEN_STAFF', `${base}/items/${candidates[1].id}/ready`)).status).toBe(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('READY');
  });

  it('audits branch corrections using actual prior and updated values', async () => {
    const result = await post('ADMIN', '/api/admin/corrections', {
      resourceType: 'shop', resourceId: shopId, reason: 'Correct spelling in the branch listing', proposed: { name: 'Workflow branch corrected' },
    });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(result.body.data.name).toBe('Workflow branch corrected');
    const event = await prisma.auditLog.findFirstOrThrow({ where: { action: 'ADMINISTRATIVE_CORRECTION', resourceId: shopId } });
    expect(event.beforeJson).toMatchObject({ name: 'Workflow test branch' });
    expect(event.afterJson).toMatchObject({ name: 'Workflow branch corrected' });
  });


  it('reconciles cash received and change against a cashier closing balance', async () => {
    const sessions = `/api/operations/${shopId}/cashier-sessions`;
    const opened = await post('CASHIER', `${sessions}/open`, { openingBalance: '100.00' });
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    const created = await post('CASHIER', `/api/orders/${shopId}`, { type: 'TAKEAWAY', items: [{ menuItemId, quantity: 1 }] }, randomUUID());
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const paid = await post('CASHIER', `/api/payments/${shopId}/${created.body.data.id}/pay`, { methodCode: 'CASH', receivedAmount: '20.00' }, randomUUID());
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    const expected = (await import('@prisma/client')).Prisma.Decimal.add(100, paid.body.data.payment.amount).toFixed(2);
    const closed = await post('CASHIER', `${sessions}/close`, { actualClosingBalance: expected });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body.data.difference).toBe('0');
    expect(Number(closed.body.data.expectedClosingBalance)).toBe(Number(expected));
  });

  it('accepts a real PNG for assigned task evidence and completes the task', async () => {
    const { agent, csrf } = accounts.get('WAITER')!;
    const member = (await agent.get('/api/auth/me')).body.data.id;
    const task = await post('MANAGER', `/api/tasks/${shopId}`, {
      title: 'Photograph clean table', scheduledStart: new Date(Date.now() - 60000).toISOString(),
      scheduledEnd: new Date(Date.now() + 4 * 60000).toISOString(),
      photoRequired: true, requiredPhotoCount: 1, memberIds: [member],
    });
    expect(task.status, JSON.stringify(task.body)).toBe(201);
    const taskId = task.body.data.id;
    const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/nb8AAAAASUVORK5CYII=', 'base64');
    const base = `/api/operations/${shopId}/tasks/${taskId}`;
    const upload = await agent.post(`${base}/photo`).set('X-CSRF-Token', csrf).attach('photos', picture, { filename: 'fixture.png', contentType: 'image/png' });
    expect(upload.status, JSON.stringify(upload.body)).toBe(201);
    const evidence = await prisma.taskPhotoEvidence.findFirstOrThrow({ where: { assignmentId: taskId } });
    const retrieved = await agent.get(`${base}/photos/${evidence.id}`);
    expect(retrieved.status).toBe(200);
    expect(retrieved.headers['cache-control']).toContain('no-store');
    expect(retrieved.body).toEqual(picture);
    expect((await post('WAITER', `/api/tasks/${shopId}/${taskId}/complete`)).body.data.status).toBe('COMPLETED');
    await (await import('node:fs/promises')).unlink(evidence.storagePath);
  });


  it('balances weighted stock, supplier payables, fulfillment, refunds, waste and payroll', async () => {
    const local = await prisma.shop.create({
      data: { code: `FIN-${tag}`, name: 'Finance fixture branch', isOpen: true, settings: { create: { taxPercent: 10 } } },
    });
    const branch = local.id;
    const cashierId = (await accounts.get('CASHIER')!.agent.get('/api/auth/me')).body.data.id as string;
    await prisma.employeeShopAssignment.create({ data: { shopId: branch, userId: cashierId } });
    const now = new Date();
    await prisma.taskAssignment.create({ data: {
      shopId: branch, title: 'Finance fixture order-taking', operationalType: 'ORDER_TAKING',
      scheduledStart: new Date(now.getTime() - 60 * 60 * 1000), scheduledEnd: new Date(now.getTime() + 60 * 60 * 1000),
      members: { create: { userId: cashierId } },
    } });
    const summaryUrl = `/api/admin/finance/summary?branchIds=${branch}`;
    const admin = accounts.get('ADMIN')!;
    const send = (path: string, body: object, key?: string) => post('ADMIN', path, body, key);
    const category = await prisma.menuCategory.create({ data: { shopId: branch, name: 'Mains' } });
    const menu = await prisma.menuItem.create({ data: { categoryId: category.id, name: 'Fixture plate', price: 25 } });
    const supplier = await send('/api/admin/suppliers', { code: `SUP-${tag}`, name: 'Fixture grower' });
    expect(supplier.status, JSON.stringify(supplier.body)).toBe(201);
    expect((await admin.agent.get('/api/admin/suppliers?limit=100')).body.data.items.some((item: any) => item.id === supplier.body.data.id)).toBe(true);
    expect((await admin.agent.patch(`/api/admin/suppliers/${supplier.body.data.id}`).set('X-CSRF-Token', admin.csrf).send({ phone: '5550100' })).status).toBe(200);
    expect((await send(`/api/admin/suppliers/${supplier.body.data.id}/archive`, { active: false, reason: 'Temporarily inactive' })).status).toBe(200);
    expect((await send(`/api/admin/suppliers/${supplier.body.data.id}/archive`, { active: true, reason: 'Supplier restored' })).status).toBe(200);
    const item = await send(`/api/inventory/${branch}/items`, { name: 'Onion', category: 'Vegetables', unit: 'KG', minimum: '0.500' });
    expect(item.status, JSON.stringify(item.body)).toBe(201);
    const ingredient = item.body.data.id;
    async function buy(quantity: string, unit: string, unitPrice: string) {
      const purchaseBody = {
        shopId: branch, supplierId: supplier.body.data.id, purchaseDate: new Date().toISOString(),
        items: [{ inventoryItemId: ingredient, name: 'Onion', quantity, unit, unitPrice }],
      };
      const key = randomUUID();
      const [purchase, replay] = await Promise.all([
        send('/api/admin/purchases', purchaseBody, key),
        send('/api/admin/purchases', purchaseBody, key),
      ]);
      expect(purchase.status, JSON.stringify(purchase.body)).toBe(201);
      expect(replay.status, JSON.stringify(replay.body)).toBe(200);
      expect(replay.body.data.id).toBe(purchase.body.data.id);
      expect(purchase.body.data).not.toHaveProperty('requestKey');
      expect(purchase.body.data).not.toHaveProperty('requestFingerprint');
      expect((await send('/api/admin/purchases', { ...purchaseBody, notes: 'Changed request' }, key)).status).toBe(409);
      const id = purchase.body.data.id;
      const approved = await send(`/api/admin/purchases/${id}/approve`, { reason: 'Received and counted delivery' });
      expect(approved.status, JSON.stringify(approved.body)).toBe(200);
      return id;
    }
    const firstPurchase = await buy('2', 'KG', '10');
    const purchaseList = await admin.agent.get(`/api/admin/purchases?branchId=${branch}&limit=100`);
    expect(purchaseList.status).toBe(200);
    expect(purchaseList.body.data.items.some((row: any) => row.id === firstPurchase && row.items.length === 1 && row.supplier.name === 'Fixture grower')).toBe(true);
    await buy('1000', 'G', '0.04');
    const recipe = (expectedVersion: number, quantity: string) => admin.agent.put(`/api/inventory/${branch}/recipes/${menu.id}`).set('X-CSRF-Token', admin.csrf).send({
      expectedVersion, reason: 'Set tested recipe portion', ingredients: [{ inventoryItemId: ingredient, quantity, unit: 'G' }],
    });
    expect((await recipe(0, '500')).status).toBe(200);
    const cashier = accounts.get('CASHIER')!;
    const cashierPost = (path: string, body: object, key?: string) => {
      const call = cashier.agent.post(path).set('X-CSRF-Token', cashier.csrf);
      if (key) call.set('Idempotency-Key', key);
      return call.send(body);
    };
    const ordered = await cashierPost(`/api/orders/${branch}`, { type: 'TAKEAWAY', items: [{ menuItemId: menu.id, quantity: 2 }] }, randomUUID());
    expect(ordered.status, JSON.stringify(ordered.body)).toBe(201);
    const orderId = ordered.body.data.id;
    const paid = await cashierPost(`/api/payments/${branch}/${orderId}/pay`, { methodCode: 'CASH', receivedAmount: '55.00' }, randomUUID());
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    const depositPeriod = await admin.agent.get(summaryUrl);
    expect(depositPeriod.body.data.sales.grossSales).toBe('0.00');
    expect(depositPeriod.body.data.cash.receipts).toBe('55.00');
    expect((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: ingredient } })).quantity.toString()).toBe('3');

    const ticket = await prisma.kitchenTicket.findFirstOrThrow({ where: { orderId } });
    for (const status of ['ACCEPTED', 'PREPARING', 'READY']) {
      expect((await send(`/api/kitchen/${branch}/tickets/${ticket.id}/status`, { status })).status).toBe(200);
    }
    const handoff = await send(`/api/orders/${branch}/${orderId}/status`, { status: 'COMPLETED' });
    expect(handoff.status, JSON.stringify(handoff.body)).toBe(200);
    expect((await recipe(1, '900')).status).toBe(200);
    await buy('1', 'KG', '30');
    const waste = await send(`/api/inventory/${branch}/items/${ingredient}/adjust`, { quantity: '0.300', type: 'WASTAGE', note: 'Spoilage counted' });
    expect(waste.status, JSON.stringify(waste.body)).toBe(200);
    const settlementPath = `/api/admin/purchases/${firstPurchase}/settlements`;
    const supplierKey = randomUUID();
    const settlement = { amount: '10.00', method: 'CASH', reason: 'Recorded first installment' };
    const retried = await Promise.all([send(settlementPath, settlement, supplierKey), send(settlementPath, settlement, supplierKey)]);
    expect(retried.map((response) => response.status).sort()).toEqual([200, 201]);
    const outstanding = await admin.agent.get(`/api/admin/finance/supplier-balances?branchIds=${branch}`);
    expect(outstanding.body.data.items[0].outstanding).toBe('80');

    const expense = await send('/api/admin/expenses', { shopId: branch, category: 'Utilities', amount: '3.00', expenseDate: new Date().toISOString(), paymentStatus: 'PAID' });
    expect(expense.status, JSON.stringify(expense.body)).toBe(201);
    expect((await send(`/api/admin/expenses/${expense.body.data.id}/approve`, { reason: 'Utility receipt reviewed' })).status).toBe(200);
    const datedExpenses = await admin.agent.get(`/api/admin/expenses?branchId=${branch}&start=${encodeURIComponent(new Date(Date.now() - 86400000).toISOString())}&end=${encodeURIComponent(new Date(Date.now() + 86400000).toISOString())}`);
    expect(datedExpenses.status).toBe(200);
    expect(datedExpenses.body.data.items.some((item: any) => item.id === expense.body.data.id)).toBe(true);
    expect((await admin.agent.get('/api/admin/expenses?start=not-a-date')).status).toBe(400);
    const waiter = await prisma.role.findUniqueOrThrow({ where: { name: 'WAITER' } });
    const payee = await prisma.user.create({ data: { email: `accounting-${tag}@restaurant.test`, fullName: 'Accounting fixture', roleId: waiter.id, passwordHash: await argon2.hash(password) } });
    await prisma.employeeShopAssignment.create({ data: { userId: payee.id, shopId: branch } });
    const date = new Date().toISOString();
    const payroll = await send('/api/admin/payroll', { shopId: branch, userId: payee.id, periodStart: date, periodEnd: date, baseSalary: '4.00' });
    expect(payroll.status, JSON.stringify(payroll.body)).toBe(201);
    const payrollPath = `/api/admin/payroll/${payroll.body.data.id}`;
    expect((await send(`${payrollPath}/approve`, { reason: 'Verified payroll amount' })).status).toBe(200);
    expect((await send(`${payrollPath}/pay`, { reason: 'Recorded cash payout' })).status).toBe(200);
    const payrollList = await admin.agent.get(`/api/admin/payroll?branchId=${branch}`);
    expect(payrollList.status).toBe(200);
    expect(payrollList.body.data.items.find((item: any) => item.id === payroll.body.data.id)).toMatchObject({ status: 'PAID', user: { id: payee.id, fullName: 'Accounting fixture' }, shop: { id: branch, name: expect.any(String) } });

    const refundPath = `/api/operations/${branch}/refunds`;
    const refund = await send(`${refundPath}/${paid.body.data.payment.id}/request`, { amount: '11.00', reason: 'Returned one charge' }, randomUUID());
    expect(refund.status, JSON.stringify(refund.body)).toBe(201);
    const adminRefundList = await accounts.get('ADMIN')!.agent.get(refundPath);
    expect(adminRefundList.status).toBe(200);
    expect(adminRefundList.body.data.refunds.some((item: any) => item.id === refund.body.data.id)).toBe(true);
    expect((await send(`${refundPath}/${refund.body.data.id}/approve`, { decision: 'APPROVED', payoutMethod: 'CASH', reason: 'Approved and paid refund' })).status).toBe(200);
    const reconciled = await admin.agent.get(summaryUrl);
    expect(reconciled.status, JSON.stringify(reconciled.body)).toBe(200);
    const totals = reconciled.body.data;
    expect(totals.sales).toMatchObject({ grossSales: '50.00', returns: '10.00', netSales: '40.00', tax: '4.00', cogs: '20.00', grossProfit: '20.00', netProfit: '6.00', margin: '15.00' });
    expect(totals.expenses).toMatchObject({ operating: '3.00', payroll: '4.00', waste: '7.00' });
    expect(totals.cash).toMatchObject({ receipts: '55.00', disbursements: '28.00', net: '27.00' });
    expect(totals.stock.currentKnownValue).toBe('63.00');
    expect(totals.reconciliation.balanced).toBe(true);
    expect(Object.values(totals.coverage).every((count) => count === 0)).toBe(true);
    const snapshot = await prisma.saleCostSnapshot.findFirstOrThrow({ where: { orderId } });
    expect(snapshot.ingredientsCost?.toFixed(2)).toBe('20.00');
    expect(snapshot.recipeVersion).toBe(1);
    expect(await prisma.inventoryTransaction.count({ where: { itemId: ingredient, type: 'SALE_USAGE' } })).toBe(0);
    const destination = await prisma.shop.create({ data: { code: `DST-${tag}`, name: 'Transfer fixture branch', isOpen: true } });
    const received = await send(`/api/inventory/${destination.id}/items`, { name: 'Onion', category: 'Vegetables', unit: 'G' });
    expect(received.status).toBe(201);
    const transferPath = `/api/inventory/${branch}/transfers`;
    const transferInput = { itemId: ingredient, destinationShopId: destination.id, destinationItemId: received.body.data.id, quantity: '0.900', reason: 'Share remaining ingredient stock' };
    const transferKey = randomUUID();
    const transfer = await send(transferPath, transferInput, transferKey);
    const repeat = await send(transferPath, transferInput, transferKey);
    expect(transfer.status, JSON.stringify(transfer.body)).toBe(201);
    expect(repeat.status).toBe(200);
    expect(transfer.body.data.cost).toBe('21.00');
    const destinationStock = await prisma.inventoryItem.findUniqueOrThrow({ where: { id: received.body.data.id } });
    expect(destinationStock.quantity.toString()).toBe('900');
    expect(destinationStock.stockValue?.toFixed(2)).toBe('21.00');
    const history = await admin.agent.get(`/api/inventory/${branch}/items/${ingredient}/history`);
    expect(history.status, JSON.stringify(history.body)).toBe(200);
    expect(history.body.data.opening.quantity).toBe('0');
    expect(history.body.data.closing).toMatchObject({ quantity: '1.8', value: '42' });
    expect(history.body.data.items.filter((row: { purchase: object | null }) => row.purchase)).toHaveLength(3);
    const contributions = await admin.agent.get(`/api/admin/finance/items?branchIds=${branch}`);
    expect(contributions.status, JSON.stringify(contributions.body)).toBe(200);
    expect(contributions.body.data.items[0].grossContributionBeforeReturns).toBe('30.00');
    const csv = await admin.agent.get(`/api/admin/finance/journals.csv?branchIds=${branch}`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('SUPPLIER_SETTLEMENT');
    expect((await accounts.get('WAITER')!.agent.get(summaryUrl)).status).toBe(403);
  }, 20000);


  it('keeps missing historical cost visible until an audited correction supplies evidence', async () => {
    const original = await prisma.saleCostSnapshot.findFirstOrThrow({
      where: { order: { shopId }, missingReason: 'RECIPE_NOT_CONFIGURED' }, include: { order: true },
    });
    const path = `/api/admin/finance/sale-costs/${original.id}/correct`;
    const inputs = { additionalCost: '2.50', reason: 'Verified against dated production sheet', evidence: 'Fixture evidence reference 102' };
    const [first, second] = await Promise.all([post('ADMIN', path, inputs), post('ADMIN', path, inputs)]);
    expect([first.status, second.status].sort(), JSON.stringify([first.body, second.body])).toEqual([201, 409]);
    const updated = await prisma.saleCostSnapshot.findUniqueOrThrow({ where: { id: original.id }, include: { correction: true } });
    expect(updated.missingReason).toBe('RECIPE_NOT_CONFIGURED');
    expect(updated.ingredientsCost?.toFixed(2)).toBe('0.00');
    expect(updated.correction?.adjustment.toFixed(2)).toBe('2.50');
    const entry = await prisma.accountingJournal.findUniqueOrThrow({ where: { kind_sourceId: { kind: 'SALE_COST_CORRECTION', sourceId: updated.correction!.id } }, include: { lines: true } });
    expect(entry.date).toEqual(original.order.recognizedAt);
    expect(entry.lines.find((line) => line.account === 'COST_OF_GOODS_SOLD')?.debit.toFixed(2)).toBe('2.50');
    expect(await prisma.auditLog.count({ where: { resourceId: original.id, action: 'SALE_COST_CORRECTED' } })).toBe(1);
  });


  it('changes an administrative account, revokes its previous session and records sanitized evidence', async () => {
    const email = `edited-manager-${tag}@example.test`;
    const created = await post('ADMIN', '/api/admin/users', { fullName: 'Directory fixture', email, password, role: 'MANAGER', shopIds: [shopId], reason: 'Add a fixture manager' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.data.id;
    expect(created.body.data).not.toHaveProperty('passwordHash');
    const fixture = request.agent(app);
    expect((await fixture.post('/api/auth/login').send({ email, password })).status).toBe(200);
    const admin = accounts.get('ADMIN')!;
    const edited = await admin.agent.patch(`/api/admin/users/${id}`).set('X-CSRF-Token', admin.csrf).send({
      role: 'WAITER', shopIds: [shopId], phone: '555-0150', reason: 'Move fixture to service role',
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect((await fixture.get('/api/auth/me')).status).toBe(401);
    const log = await admin.agent.get(`/api/admin/audit-logs?resourceType=user&resourceId=${id}&action=USER_UPDATED`);
    expect(log.status).toBe(200);
    expect(log.body.data.items).toHaveLength(1);
    const original = log.body.data.items[0];
    expect(original.beforeJson.role.name).toBe('MANAGER');
    expect(original.afterJson.role).toBe('WAITER');
    const note = await post('ADMIN', `/api/admin/audit-logs/${original.id}/notes`, { note: 'Verified the reassignment record' });
    expect(note.status).toBe(201);
    const readNotes = await admin.agent.get(`/api/admin/audit-logs/${original.id}/notes`);
    expect(readNotes.body.data[0].resourceId).toBe(original.id);
    expect((await prisma.auditLog.findUniqueOrThrow({ where: { id: original.id } })).reason).toBe('Move fixture to service role');
    const exportFile = await admin.agent.get(`/api/admin/audit-logs.csv?resourceType=user&resourceId=${id}`);
    expect(exportFile.status).toBe(200);
    expect(exportFile.text).toContain('USER_UPDATED');
    expect(exportFile.text).not.toContain(password);
    expect(exportFile.text).not.toContain('passwordHash');
  });

  it('posts an audited inventory value without rewriting old quantity movements', async () => {
    const category = await prisma.inventoryCategory.findFirstOrThrow({ where: { shopId } });
    const stock = await prisma.inventoryItem.create({ data: { shopId, categoryId: category.id, name: 'Legacy stock', unit: 'KG', quantity: 2, minimum: 0 } });
    const movement = await prisma.inventoryTransaction.create({ data: { itemId: stock.id, userId: (await accounts.get('ADMIN')!.agent.get('/api/auth/me')).body.data.id, type: 'ADDITION', quantity: 2, balanceAfter: 2 } });
    const path = `/api/inventory/${shopId}/items/${stock.id}/valuation`;
    const corrected = await post('ADMIN', path, { expectedQuantity: '2', expectedValue: null, value: '25.00', reason: 'Recorded opening inventory value', evidence: 'Opening stock receipt fixture' });
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(200);
    expect(corrected.body.data.stockValue).toBe('25');
    expect((await prisma.inventoryTransaction.findUniqueOrThrow({ where: { id: movement.id } })).valueAfter).toBeNull();
    expect(await prisma.inventoryTransaction.count({ where: { itemId: stock.id, type: 'VALUATION' } })).toBe(1);
  });


  it('uses branch UPI QR without settling an invoice and releases takeaway after its last manual installment', async () => {
    const manager = accounts.get('MANAGER')!;
    const cashier = accounts.get('CASHIER')!;
    const branchSettings = `/api/shops/${shopId}/settings`;
    const configured = await manager.agent.patch(branchSettings).set('X-CSRF-Token', manager.csrf).send({
      upiId: `fixture-${tag}@restauranttest`, upiMerchantName: 'RestaurantOS Browser Fixture', paymentConfigReason: 'Configure disposable UPI test fixture',
    });
    expect(configured.status, JSON.stringify(configured.body)).toBe(200);
    const own = await manager.agent.get(branchSettings);
    expect(own.body.data.settings.upiId).toContain('@restauranttest');
    const isolatedBranch = await prisma.shop.create({ data: { code: `UPI-${tag}`, name: 'Manual UPI fixture', isOpen: true, settings: { create: {} } } });
    const unavailable = await manager.agent.patch(`/api/shops/${isolatedBranch.id}/settings`).set('X-CSRF-Token', manager.csrf).send({
      upiId: 'fixture@restauranttest', upiMerchantName: 'Test branch', paymentConfigReason: 'Verify manager branch scope',
    });
    expect(unavailable.status).toBe(403);
    const created = await post('CASHIER', `/api/orders/${shopId}`, { type: 'TAKEAWAY', items: [{ menuItemId, quantity: 1 }] }, randomUUID());
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const orderId = created.body.data.id;
    const base = `/api/payments/${shopId}/${orderId}`;
    const invoice = await post('CASHIER', `${base}/invoice`);
    expect(invoice.status).toBe(200);
    const qr = await cashier.agent.get(`${base}/upi-qr.svg?amount=1.00`);
    expect(qr.status).toBe(200);
    expect(qr.headers['content-type']).toContain('image/svg+xml');
    expect(qr.headers['cache-control']).toContain('no-store');
    expect(await prisma.payment.count({ where: { orderId } })).toBe(0);
    expect(await prisma.kitchenTicket.count({ where: { orderId } })).toBe(0);
    const received = { methodCode: 'UPI', amount: '1.00', reference: `RT-${tag}`, manualConfirmed: true };
    const first = await post('CASHIER', `${base}/pay`, received, randomUUID());
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.data.collected).toBe('1.00');
    expect(first.body.data.payment.invoiceId).toBe(invoice.body.data.id);
    expect(first.body.data.payment.verification).toBe('MANUAL');
    expect(await prisma.kitchenTicket.count({ where: { orderId } })).toBe(0);
    const reportPath = `/api/reports/${shopId}/sales?start=2020-01-01`;
    const summaryBefore = await manager.agent.get(reportPath);
    expect(summaryBefore.status).toBe(200);
    const reportCsv = `/api/operations/${shopId}/reports/sales.csv?start=2020-01-01`;
    const csvBefore = await manager.agent.get(reportCsv);
    expect(csvBefore.status).toBe(200);
    expect(csvBefore.text).not.toContain(created.body.data.orderNumber);
    const duplicate = await post('CASHIER', `${base}/pay`, { ...received, reference: `rt ${tag}` }, randomUUID());
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('DUPLICATE_TRANSACTION_REFERENCE');
    const partial = await cashier.agent.get(`${base}/checkout`);
    expect(partial.body.data.outstanding).toBe(first.body.data.outstanding);
    expect(partial.body.data.payments[0].confirmedBy).toBe('CASHIER');
    const finalAmount = first.body.data.outstanding;
    const confirmations = await Promise.all([0, 1].map(() => post('CASHIER', `${base}/pay`, { methodCode: 'CASH', amount: finalAmount, receivedAmount: finalAmount }, randomUUID())));
    expect(confirmations.map(({ status }) => status).sort()).toEqual([200, 409]);
    const cash = confirmations.find(({ status }) => status === 200)!;
    expect(cash.body.data.outstanding).toBe('0.00');
    expect(await prisma.invoice.count({ where: { orderId } })).toBe(1);
    expect(await prisma.kitchenTicket.count({ where: { orderId } })).toBe(1);
    expect(await prisma.accountingJournal.count({ where: { kind: 'SALE', sourceId: orderId } })).toBe(0);
    await prepare(orderId);
    expect((await post('CASHIER', `/api/orders/${shopId}/${orderId}/status`, { status: 'COMPLETED' })).status).toBe(200);
    expect(await prisma.accountingJournal.count({ where: { kind: 'SALE', sourceId: orderId } })).toBe(1);
    const summaryAfter = await manager.agent.get(reportPath);
    expect(summaryAfter.body.data.orderCount).toBe(summaryBefore.body.data.orderCount + 1);
    const csvAfter = await manager.agent.get(reportCsv);
    expect(csvAfter.text).toContain(created.body.data.orderNumber);
    expect(csvAfter.text).toContain('Generated UTC');
  });


  it('lists every allowlisted explorer model and keeps credentials out of row and export projections', async () => {
    const admin = accounts.get('ADMIN')!;
    const index = await admin.agent.get('/api/admin/explorer');
    expect(index.status).toBe(200);
    expect(index.body.data.length).toBeGreaterThan(15);
    for (const entity of index.body.data) {
      const result = await admin.agent.get(`/api/admin/explorer/${entity.id}?limit=1`);
      expect(result.status, JSON.stringify({ entity: entity.id, result: result.body })).toBe(200);
    }
    const search = await admin.agent.get(`/api/admin/explorer/users?q=admin-${tag}&sort=fullName&order=asc`);
    expect(search.status).toBe(200);
    const [user] = search.body.data.items;
    expect(user.fullName).toBe('ADMIN');
    expect(user).not.toHaveProperty('passwordHash');
    const exported = await admin.agent.get(`/api/admin/explorer/users/export.csv?q=admin-${tag}`);
    expect(exported.status).toBe(200);
    expect(exported.text).toContain(user.email);
    expect(exported.text).not.toContain('passwordHash');
    const detail = await admin.agent.get(`/api/admin/explorer/users/${user.id}`);
    expect(detail.body.data.record.id).toBe(user.id);
    expect((await accounts.get('MANAGER')!.agent.get('/api/admin/explorer')).status).toBe(403);
  });

  it('reviews a kitchen count once, reconciles disposition and leaves ingredient stock unchanged', async () => {
    const route = `/api/operations/${shopId}/remaining-food`;
    const stockCount = await prisma.inventoryTransaction.count({ where: { item: { shopId } } });
    const submitted = await post('KITCHEN_STAFF', route, { menuItemId, prepared: '12', sold: '4', wasted: '2', actual: '5' });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(201);
    const { id } = submitted.body.data;
    expect(submitted.body.data).toMatchObject({ reviewStatus: 'PENDING', expected: '6', discrepancy: '-1' });
    const review = `${route}/${id}/review`;
    const approved = { decision: 'APPROVED', carryForward: '3', dispose: '2', reason: 'Verified remaining portions against count' };
    expect((await post('KITCHEN_STAFF', review, approved)).status).toBe(403);
    expect((await post('MANAGER', review, { ...approved, dispose: '4' })).status).toBe(400);
    const other = await prisma.shop.create({ data: { code: `RFD-${tag}`, name: 'Other food report branch' } });
    expect((await post('ADMIN', `/api/operations/${other.id}/remaining-food/${id}/review`, approved)).status).toBe(404);
    const results = await Promise.all([post('MANAGER', review, approved), post('MANAGER', review, approved)]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    const mine = await accounts.get('KITCHEN_STAFF')!.agent.get(route);
    expect(mine.status).toBe(200);
    expect(mine.body.data.records.find((entry: { id: string }) => entry.id === id)).toMatchObject({ reviewStatus: 'APPROVED', carryForward: '3', dispose: '2' });
    expect(await prisma.auditLog.count({ where: { resourceId: id, action: 'REMAINING_FOOD_APPROVED' } })).toBe(1);
    expect(await prisma.inventoryTransaction.count({ where: { item: { shopId } } })).toBe(stockCount);
  });

  it('locks checklist completion until five minutes before the scheduled end', async () => {
    const member = (await accounts.get('WAITER')!.agent.get('/api/auth/me')).body.data.id;
    const base = `/api/tasks/${shopId}`;
    const tooEarly = await post('MANAGER', base, {
      title: 'Five minute server window', scheduledStart: new Date(Date.now() - 60000).toISOString(),
      scheduledEnd: new Date(Date.now() + 10 * 60000).toISOString(), completionMode: 'INDIVIDUAL',
      memberIds: [member], checklist: [{ label: 'Confirm the check', isRequired: true }],
    });
    expect(tooEarly.status, JSON.stringify(tooEarly.body)).toBe(201);
    const checklist = await prisma.taskChecklist.findFirstOrThrow({ where: { assignmentId: tooEarly.body.data.id } });
    const blocked = await post('WAITER', `${base}/${tooEarly.body.data.id}/complete`, { checklistIds: [checklist.id] });
    expect(blocked.status, JSON.stringify(blocked.body)).toBe(409);
    expect(blocked.body.error.code).toBe('TASK_COMPLETION_TOO_EARLY');

    const unlocked = await post('MANAGER', base, {
      title: 'Unlocked checklist window', scheduledStart: new Date(Date.now() - 60000).toISOString(),
      scheduledEnd: new Date(Date.now() + 4 * 60000).toISOString(), completionMode: 'INDIVIDUAL',
      memberIds: [member], checklist: [{ label: 'Finish the check', isRequired: true }],
    });
    expect(unlocked.status, JSON.stringify(unlocked.body)).toBe(201);
    const unlockedChecklist = await prisma.taskChecklist.findFirstOrThrow({ where: { assignmentId: unlocked.body.data.id } });
    const completed = await post('WAITER', `${base}/${unlocked.body.data.id}/complete`, { checklistIds: [unlockedChecklist.id] });
    expect(completed.status, JSON.stringify(completed.body)).toBe(200);
  });

  it('enforces the completion window for written tasks and rejects tasks past deadline', async () => {
    const member = (await accounts.get('WAITER')!.agent.get('/api/auth/me')).body.data.id;
    const base = `/api/tasks/${shopId}`;
    const written = await post('MANAGER', base, {
      title: 'Written instruction completion window', scheduledStart: new Date(Date.now() - 60000).toISOString(),
      scheduledEnd: new Date(Date.now() + 10 * 60000).toISOString(), memberIds: [member],
    });
    expect(written.status, JSON.stringify(written.body)).toBe(201);
    const blocked = await post('WAITER', `${base}/${written.body.data.id}/complete`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('TASK_COMPLETION_TOO_EARLY');

    const expired = await post('MANAGER', base, {
      title: 'Missed written instruction', scheduledStart: new Date(Date.now() - 10 * 60000).toISOString(),
      scheduledEnd: new Date(Date.now() - 60000).toISOString(), memberIds: [member],
    });
    expect(expired.status, JSON.stringify(expired.body)).toBe(201);
    const late = await post('WAITER', `${base}/${expired.body.data.id}/complete`);
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('TASK_DEADLINE_PASSED');
  });

  it('persists manager task type and accepts optional photo evidence', async () => {
    const { agent, csrf } = accounts.get('WAITER')!;
    const member = (await agent.get('/api/auth/me')).body.data.id;
    const created = await post('MANAGER', `/api/tasks/${shopId}`, {
      title: 'Optional evidence setup', operationalType: 'PHOTO_EVIDENCE', photoAllowed: true,
      scheduledStart: new Date(Date.now() - 60000).toISOString(), scheduledEnd: new Date(Date.now() + 4 * 60000).toISOString(),
      memberIds: [member], checklist: [{ label: 'Optional mop check', isRequired: false }],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.data).toMatchObject({ operationalType: 'PHOTO_EVIDENCE', photoAllowed: true, photoRequired: false });
    const taskId = created.body.data.id;
    expect(await prisma.taskChecklist.findMany({ where: { assignmentId: taskId }, select: { label: true, isRequired: true } })).toEqual([{ label: 'Optional mop check', isRequired: false }]);
    const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/nb8AAAAASUVORK5CYII=', 'base64');
    const uploaded = await agent.post(`/api/operations/${shopId}/tasks/${taskId}/photo`).set('X-CSRF-Token', csrf).attach('photos', picture, { filename: 'optional.png', contentType: 'image/png' });
    expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(201);
    expect(await prisma.taskPhotoEvidence.count({ where: { assignmentId: taskId, userId: member } })).toBe(1);
    const evidence = await prisma.taskPhotoEvidence.findFirstOrThrow({ where: { assignmentId: taskId, userId: member }, select: { storagePath: true } });
    await (await import('node:fs/promises')).unlink(evidence.storagePath);
    await prisma.taskAssignment.update({ where: { id: taskId }, data: { scheduledEnd: new Date(Date.now() - 1000) } });
    const lateEvidence = await agent.post(`/api/operations/${shopId}/tasks/${taskId}/photo`).set('X-CSRF-Token', csrf).attach('photos', picture, { filename: 'late.png', contentType: 'image/png' });
    expect(lateEvidence.status).toBe(404);
  });

  it('checks live branch membership, permissions and session revocation on the existing socket', async () => {
    const http = createServer(app).listen(0, '127.0.0.1');
    await once(http, 'listening');
    const endpoint = http.address();
    if (!endpoint || typeof endpoint === 'string') throw new Error('Socket fixture failed to bind');
    const server = new SocketServer(http);
    initializeSockets(server);
    const manager = accounts.get('MANAGER')!;
    const cashier = accounts.get('CASHIER')!;
    const admin = accounts.get('ADMIN')!;
    const actorId = (await manager.agent.get('/api/auth/me')).body.data.id;
    const client = connectSocket(`http://127.0.0.1:${endpoint.port}`, { extraHeaders: { Cookie: manager.cookie }, reconnection: false, transports: ['websocket'] });
    const cashierClient = connectSocket(`http://127.0.0.1:${endpoint.port}`, { extraHeaders: { Cookie: cashier.cookie }, reconnection: false, transports: ['websocket'] });
    function receive(event: string): Promise<[{ eventId?: string }]> {
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          client.off(event, handler);
          reject(new Error(`Timed out waiting for ${event}`));
        }, 3000);
        function handler(payload: { eventId?: string }) {
          clearTimeout(timeout);
          resolve([payload]);
        }
        client.once(event, handler);
      });
    }
    try {
      await receive('connect');
      const cashierConnected = new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Timed out waiting for cashier socket connection')), 3000);
        cashierClient.once('connect', () => { clearTimeout(timeout); resolve(); });
      });
      await cashierConnected;
      const other = await prisma.shop.create({ data: { code: `LIVE-${tag}`, name: 'Other live branch' } });
      expect(await client.timeout(2000).emitWithAck('shop.subscribe', { shopId: other.id })).toEqual({ ok: false });
      expect(await client.timeout(2000).emitWithAck('shop.subscribe', { shopId })).toEqual({ ok: true });
      expect(await cashierClient.timeout(2000).emitWithAck('shop.subscribe', { shopId })).toEqual({ ok: true });
      const orderReceived = receive('order.updated');
      await publishShopEvent(server, 'order.updated', 'fixture-allowed', { shopId });
      expect((await orderReceived)[0].eventId).toBe('fixture-allowed');
      const revisionReceived = receive('order.revised');
      await publishShopEvent(server, 'order.revised', 'fixture-revision', { shopId });
      expect((await revisionReceived)[0].eventId).toBe('fixture-revision');
      const paymentRequested = new Promise<{ eventId?: string }>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Timed out waiting for payment.requested')), 3000);
        cashierClient.once('payment.requested', (payload: { eventId?: string }) => { clearTimeout(timeout); resolve(payload); });
      });
      await publishShopEvent(server, 'payment.requested', 'fixture-payment-request', { shopId });
      expect((await paymentRequested).eventId).toBe('fixture-payment-request');
      const editPermission = (allowed: boolean) => admin.agent.put('/api/admin/permissions').set('X-CSRF-Token', admin.csrf).send({
        roleName: 'MANAGER', module: 'ORDERS', action: 'VIEW', allowed, reason: 'Verify live permission behavior',
      });
      expect((await editPermission(false)).status).toBe(200);
      try {
        const restricted: string[] = [];
        client.on('order.updated', (event) => { restricted.push(event.eventId); });
        await publishShopEvent(server, 'order.updated', 'fixture-restricted', { shopId });
        const next = receive('shop.updated');
        await publishShopEvent(server, 'shop.updated', 'fixture-independent', { shopId });
        await next;
        expect(restricted).toEqual([]);
      } finally { expect((await editPermission(true)).status).toBe(200); }
      expect((await post('ADMIN', `/api/admin/users/${actorId}/revoke-sessions`, { reason: 'End the manager fixture session' })).status).toBe(200);
      const revoked = receive('auth:revoked');
      await publishShopEvent(server, 'shop.updated', 'fixture-after-revocation', { shopId });
      await revoked;
      expect((await manager.agent.get('/api/auth/me')).status).toBe(401);
    } finally {
      client.close();
      cashierClient.close();
      await server.close();
    }
  });


});
