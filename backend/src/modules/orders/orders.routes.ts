import { routeParams } from '../../utils/routeParams.js';
import { createHash, randomUUID } from 'node:crypto';
import { OrderStatus, Prisma, type OrderItem } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { requireAuth, requireRole, requireShop } from '../../middleware/auth.js';
import { ApiError, ok } from '../../utils/api.js';
import { assertServiceTransition, collectedPaymentSelection, createKitchenTicket, finishTableSession, initialOrderStatus, lockOrder, markTableCleaned, openOrderTableSession } from './orderWorkflow.js';

import { recognizeSale } from '../accounting/sales.js';

export const ordersRouter = Router();
ordersRouter.use(requireAuth);

const lineSchema = z.object({ id: z.string().min(1).max(191).optional(), menuItemId: z.string().min(1).max(191), quantity: z.number().int().min(1).max(99), instructions: z.string().trim().max(300).optional() });
const createSchema = z.object({ type: z.enum(['DINE_IN', 'TAKEAWAY']), visitId: z.string().min(1).max(191).optional(), tableId: z.string().min(1).max(191).optional(), tableSessionId: z.string().min(1).max(191).optional(), seatingReference: z.string().trim().max(80).optional(), customerName: z.string().trim().min(2).max(100).optional(), customerPhone: z.string().trim().min(7).max(20).optional(), items: z.array(lineSchema.omit({ id: true })).min(1).max(100) }).superRefine((input, ctx) => {
  if (input.tableId && input.tableSessionId) {
    ctx.addIssue({ code: 'custom', path: ['tableId'], message: 'Choose a table or a table session, not both' });
  }
  if (input.type === 'TAKEAWAY' && (input.tableId || input.tableSessionId || input.seatingReference)) {
    ctx.addIssue({ code: 'custom', path: ['seatingReference'], message: 'Takeaway orders cannot have a seating reference' });
  }
});
const editSchema = z.object({ version: z.number().int().min(1), reason: z.string().trim().min(3).max(300), items: z.array(lineSchema).min(1).max(100) });
const listSchema = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(50).default(20), status: z.enum(OrderStatus).optional() });
const visitListSchema = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(50).default(20), search: z.string().trim().max(120).default('') });
const createVisitSchema = z.object({ type: z.enum(['DINE_IN', 'TAKEAWAY']), customerName: z.string().trim().min(2).max(100), customerPhone: z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/), seatingReference: z.string().trim().max(80).optional() }).superRefine((input, ctx) => {
  if (input.type === 'TAKEAWAY' && input.seatingReference) ctx.addIssue({ code: 'custom', path: ['seatingReference'], message: 'Takeaway visits cannot have a seating reference' });
});
const readCommitted = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted };
const createScope = 'order.create';
const editScope = 'order.edit';
const createVisitScope = 'customer-visit.create';
const tableSelection = { include: { table: { select: { id: true, number: true, name: true, status: true } } } } satisfies Prisma.Order$tableSessionArgs;
const listInclude = { items: true, tableSession: tableSelection, kitchenTickets: { orderBy: { revisionNumber: 'desc' }, take: 1 }, payments: collectedPaymentSelection } satisfies Prisma.OrderInclude;

function isFullyFunded(order: { confirmedTotal: Prisma.Decimal | null; total: Prisma.Decimal; payments: { id: string }[] }) {
  return order.confirmedTotal === null ? order.payments.length > 0 : order.confirmedTotal.gte(order.total);
}

function publicOrder<T extends Parameters<typeof isFullyFunded>[0]>(order: T) {
  const { payments: _payments, ...rest } = order;
  return { ...rest, paymentCollected: isFullyFunded(order) };
}

const visitSummaryOrders = {
  select: { id: true, orderNumber: true, type: true, status: true, total: true, confirmedTotal: true, createdAt: true, items: { select: { id: true } } },
  orderBy: { createdAt: 'asc' as const },
};

function publicVisit<T extends { status: string; orders: Array<{ status: string; total: Prisma.Decimal; confirmedTotal: Prisma.Decimal | null }> }>(visit: T) {
  const activeOrders = visit.orders.filter((order) => order.status !== 'CANCELLED');
  const total = activeOrders.reduce((sum, order) => sum.add(order.total), new Prisma.Decimal(0));
  const paid = activeOrders.reduce((sum, order) => sum.add(order.confirmedTotal ?? 0), new Prisma.Decimal(0));
  const allCancelled = visit.orders.length > 0 && activeOrders.length === 0;
  const complete = activeOrders.length > 0 && activeOrders.every((order) => order.status === 'COMPLETED' && (order.confirmedTotal?.gte(order.total) ?? false));
  const status = visit.status === 'CANCELLED' || allCancelled ? 'CANCELLED' : visit.orders.length === 0 ? 'OPEN' : complete ? 'COMPLETED' : 'ONGOING';
  return { ...visit, status, total, paidAmount: paid, outstandingAmount: Prisma.Decimal.max(total.minus(paid), 0) };
}

function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function orderTotals(lines: { lineTotal: Prisma.Decimal }[], taxPercent: Prisma.Decimal) {
  const subtotal = lines.reduce((sum, line) => sum.add(line.lineTotal), new Prisma.Decimal(0));
  const tax = subtotal.mul(taxPercent).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const total = subtotal.add(tax);
  if (total.gte('10000000000')) throw new ApiError(400, 'Order total exceeds the supported amount', 'ORDER_TOTAL_LIMIT');
  return { subtotal, tax, total };
}

function localOrderTime(timezone: string, now = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
  } catch {
    throw new ApiError(409, 'The shop timezone is invalid. Update shop settings before taking orders.', 'SHOP_TIMEZONE_INVALID');
  }
}

async function requireActiveOrderTakingAssignment(tx: Prisma.TransactionClient, shopId: string, userId: string, now: Date) {
  const assignments = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT a.id
    FROM TaskAssignment a
    INNER JOIN TaskAssignmentMember m ON m.assignmentId = a.id
    WHERE a.shopId = ${shopId}
      AND a.operationalType = 'ORDER_TAKING'
      AND a.status IN ('SCHEDULED', 'AVAILABLE', 'IN_PROGRESS')
      AND a.scheduledStart <= ${now}
      AND a.scheduledEnd > ${now}
      AND m.userId = ${userId}
      AND m.status IN ('SCHEDULED', 'AVAILABLE', 'IN_PROGRESS')
    LIMIT 1
    FOR SHARE
  `;
  if (!assignments.length) {
    throw new ApiError(403, 'You need an active ORDER_TAKING assignment to create new orders', 'ORDER_TAKING_TASK_REQUIRED');
  }
}

function isWithinBranchOrderHours(settings: { orderStartTime: string | null; orderEndTime: string | null; timezone: string } | null, now: Date) {
  if (!settings?.orderStartTime || !settings.orderEndTime) return true;
  const current = localOrderTime(settings.timezone, now);
  const start = settings.orderStartTime;
  const end = settings.orderEndTime;
  return start === end || (start < end ? current >= start && current < end : current >= start || current < end);
}

async function assertVisitWindow(tx: Prisma.TransactionClient, shopId: string, userId: string, type: 'DINE_IN' | 'TAKEAWAY', now: Date) {
  await requireActiveOrderTakingAssignment(tx, shopId, userId, now);
  const shop = await tx.shop.findFirst({ where: { id: shopId, active: true, archivedAt: null }, include: { settings: true } });
  if (!shop) throw new ApiError(404, 'Shop not found', 'SHOP_NOT_FOUND');
  if (!shop.isOpen) throw new ApiError(409, 'The shop is closed for orders', 'SHOP_CLOSED');
  if (type === 'DINE_IN' ? shop.settings?.dineInAvailable === false : shop.settings?.takeawayAvailable === false) {
    throw new ApiError(409, 'This order type is disabled for the shop', 'ORDER_TYPE_DISABLED');
  }
  if (!isWithinBranchOrderHours(shop.settings, now)) throw new ApiError(409, 'The shop is outside its order-taking hours', 'SHOP_ORDER_HOURS');
}

async function availableMenu(tx: Prisma.TransactionClient, shopId: string, ids: string[]) {
  const itemIds = [...new Set(ids)];
  const menu = await tx.menuItem.findMany({ where: { id: { in: itemIds }, active: true, soldOut: false, category: { shopId, active: true } } });
  if (menu.length !== itemIds.length) throw new ApiError(400, 'One or more menu items are unavailable', 'MENU_ITEM_UNAVAILABLE');
  return new Map(menu.map((item) => [item.id, item]));
}

async function replay(key: string, fingerprint: string) {
  const previous = await prisma.idempotencyKey.findUnique({ where: { key } });
  if (!previous) return null;
  if (previous.fingerprint !== fingerprint) throw new ApiError(409, 'This idempotency key was used for a different request', 'IDEMPOTENCY_CONFLICT');
  return previous.resultJson;
}

ordersRouter.get('/:shopId', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const { page, limit, status } = listSchema.parse(req.query);
    const where = { shopId: params.shopId, status };
    const [items, total] = await Promise.all([
      prisma.order.findMany({ where, include: listInclude, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit }),
      prisma.order.count({ where }),
    ]);
    ok(res, { items: items.map(publicOrder), pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { next(error); }
});

ordersRouter.get('/:shopId/visits', requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    const { page, limit, search } = visitListSchema.parse(req.query);
    const where: Prisma.CustomerVisitWhereInput = {
      shopId,
      ...(search ? { OR: [
        { customerName: { contains: search } }, { customerPhone: { contains: search } },
        { visitNumber: { contains: search } }, { orders: { some: { orderNumber: { contains: search } } } },
      ] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.customerVisit.findMany({ where, include: { orders: visitSummaryOrders }, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit }),
      prisma.customerVisit.count({ where }),
    ]);
    ok(res, { items: items.map(publicVisit), pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { next(error); }
});

ordersRouter.post('/:shopId/visits', requireRole('WAITER', 'CASHIER'), requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    const input = createVisitSchema.parse(req.body);
    const actor = req.auth!;
    if ((actor.role === 'WAITER' && input.type !== 'DINE_IN') || (actor.role === 'CASHIER' && input.type !== 'TAKEAWAY')) {
      throw new ApiError(403, 'Your role cannot create this visit type', 'ORDER_ROLE');
    }
    const suppliedKey = req.headers['idempotency-key'];
    if (typeof suppliedKey !== 'string' || suppliedKey.length < 8 || suppliedKey.length > 200) throw new ApiError(400, 'An idempotency key is required', 'IDEMPOTENCY_REQUIRED');
    const key = hash([createVisitScope, shopId, actor.userId, suppliedKey]);
    const fingerprint = hash(input);
    const previous = await replay(key, fingerprint);
    if (previous) { ok(res, previous); return; }
    try {
      const result = await prisma.$transaction(async (tx) => {
        await tx.idempotencyKey.create({ data: { key, scope: createVisitScope, actorId: actor.userId, shopId, fingerprint, expiresAt: new Date(Date.now() + 86_400_000) } });
        await tx.$queryRaw`SELECT id FROM Shop WHERE id = ${shopId} FOR UPDATE`;
        const now = new Date();
        await assertVisitWindow(tx, shopId, actor.userId, input.type, now);
        const visit = await tx.customerVisit.create({ data: {
          shopId, visitNumber: `VIS-${randomUUID().toUpperCase()}`, type: input.type,
          customerName: input.customerName, customerPhone: input.customerPhone,
          seatingReference: input.seatingReference || null, openedById: actor.userId,
        }, include: { orders: visitSummaryOrders } });
        await tx.auditLog.create({ data: { shopId, actorId: actor.userId, module: 'ORDERS', action: 'CUSTOMER_VISIT_CREATED', resourceType: 'customer_visit', resourceId: visit.id, requestId: String(req.headers['x-request-id']), afterJson: { visitNumber: visit.visitNumber, type: visit.type } } });
        await tx.outboxEvent.create({ data: { type: 'customer.visit.created', payload: { shopId, visitId: visit.id } } });
        const value = publicVisit(visit);
        await tx.idempotencyKey.update({ where: { key }, data: { resultJson: JSON.parse(JSON.stringify(value)) } });
        return value;
      }, readCommitted);
      ok(res, result, 201);
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const raced = await replay(key, fingerprint);
      if (!raced) throw error;
      ok(res, raced);
    }
  } catch (error) { next(error); }
});

ordersRouter.get('/:shopId/visits/:visitId', requireShop, async (req, res, next) => {
  try {
    const { shopId, visitId } = routeParams(req);
    const visit = await prisma.customerVisit.findFirst({
      where: { id: visitId, shopId },
      include: {
        orders: {
          include: { ...listInclude, revisions: { orderBy: { revisionNumber: 'desc' } }, statusHistory: { orderBy: { createdAt: 'asc' } }, kitchenTickets: { include: { items: true }, orderBy: { revisionNumber: 'desc' } } },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!visit) throw new ApiError(404, 'Customer visit not found', 'CUSTOMER_VISIT_NOT_FOUND');
    ok(res, publicVisit({ ...visit, orders: visit.orders.map(publicOrder) }));
  } catch (error) { next(error); }
});

ordersRouter.get('/:shopId/:orderId', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const order = await prisma.order.findFirst({
      where: { id: params.orderId, shopId: params.shopId },
      include: { ...listInclude, revisions: { orderBy: { revisionNumber: 'desc' } }, statusHistory: { orderBy: { createdAt: 'asc' } }, kitchenTickets: { include: { items: true }, orderBy: { revisionNumber: 'desc' } } },
    });
    if (!order) throw new ApiError(404, 'Order not found', 'ORDER_NOT_FOUND');
    ok(res, publicOrder(order));
  } catch (error) { next(error); }
});

ordersRouter.post('/:shopId', requireRole('WAITER', 'CASHIER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = createSchema.parse(req.body);
    const actor = req.auth!;
    const shopId = params.shopId;
    const requestId = String(req.headers['x-request-id']);
    if ((actor.role === 'WAITER' && input.type !== 'DINE_IN') || (actor.role === 'CASHIER' && input.type !== 'TAKEAWAY')) {
      throw new ApiError(403, 'Your role cannot create this order type', 'ORDER_ROLE');
    }
    const idem = req.headers['idempotency-key'];
    if (typeof idem !== 'string' || idem.length < 8 || idem.length > 200) throw new ApiError(400, 'An idempotency key is required', 'IDEMPOTENCY_REQUIRED');
    const key = hash([createScope, shopId, actor.userId, idem]);
    const fingerprint = hash(input);
    const previous = await replay(key, fingerprint);
    if (previous) { ok(res, previous); return; }

    // A pre-migration retry can recover the original order only within its recorded owner and shop.
    const legacy = await prisma.idempotencyKey.findUnique({ where: { key: idem } });
    if (legacy?.scope === createScope && legacy.actorId === null && legacy.resultJson && typeof legacy.resultJson === 'object' && !Array.isArray(legacy.resultJson)) {
      const { id, shopId: previousShop, createdById } = legacy.resultJson;
      if (typeof id === 'string' && previousShop === shopId && createdById === actor.userId) {
        const existingOrder = await prisma.order.findFirst({ where: { id, shopId, createdById }, include: listInclude });
        if (existingOrder) { ok(res, publicOrder(existingOrder)); return; }
      }
    }

    try {
      const order = await prisma.$transaction(async (tx) => {
        await tx.idempotencyKey.create({ data: { key, scope: createScope, actorId: actor.userId, shopId, fingerprint, expiresAt: new Date(Date.now() + 86_400_000) } });
        await tx.$queryRaw`SELECT id FROM Shop WHERE id = ${shopId} FOR UPDATE`;
        const shop = await tx.shop.findFirst({ where: { id: shopId, active: true }, include: { settings: true } });
        if (!shop) throw new ApiError(404, 'Shop not found', 'SHOP_NOT_FOUND');
        if (!shop.isOpen) throw new ApiError(409, 'The shop is closed for orders', 'SHOP_CLOSED');
        const now = new Date();
        await requireActiveOrderTakingAssignment(tx, shopId, actor.userId, now);
        const settings = shop.settings;
        if (input.type === 'DINE_IN' ? settings?.dineInAvailable === false : settings?.takeawayAvailable === false) {
          throw new ApiError(409, 'This order type is disabled for the shop', 'ORDER_TYPE_DISABLED');
        }
        if (settings?.orderStartTime && settings.orderEndTime) {
          const now = localOrderTime(settings.timezone);
          const start = settings.orderStartTime;
          const end = settings.orderEndTime;
          const isWithinHours = start === end || (start < end ? now >= start && now < end : now >= start || now < end);
          if (!isWithinHours) throw new ApiError(409, 'The shop is outside its order-taking hours', 'SHOP_ORDER_HOURS');
        }
        let visit: { id: string; type: 'DINE_IN' | 'TAKEAWAY'; status: 'OPEN' | 'CANCELLED'; customerName: string; customerPhone: string; seatingReference: string | null } | null = null;
        if (input.visitId) {
          await tx.$queryRaw`SELECT id FROM CustomerVisit WHERE id = ${input.visitId} AND shopId = ${shopId} FOR SHARE`;
          visit = await tx.customerVisit.findFirst({ where: { id: input.visitId, shopId } });
          if (!visit || visit.status !== 'OPEN') throw new ApiError(404, 'Open customer visit not found', 'CUSTOMER_VISIT_NOT_FOUND');
          if (visit.type !== input.type) throw new ApiError(409, 'Order type must match the customer visit', 'CUSTOMER_VISIT_TYPE');
        }
        const menu = await availableMenu(tx, shopId, input.items.map((item) => item.menuItemId));
        const items = input.items.map((line) => {
          const item = menu.get(line.menuItemId)!;
          return { menuItemId: item.id, nameSnapshot: item.name, quantity: line.quantity, unitPrice: item.price, lineTotal: item.price.mul(line.quantity), instructions: line.instructions || null };
        });
        const status = initialOrderStatus(input.type, settings?.takeawayStartsBeforePayment ?? false);
        const taxRateSnapshot = settings?.taxPercent ?? new Prisma.Decimal(0);
        const tableSessionId = input.type === 'DINE_IN' && (input.tableId || input.tableSessionId) ? await openOrderTableSession(tx, shopId, input.tableId, input.tableSessionId) : null;
        const created = await tx.order.create({
          data: { shopId, orderNumber: `ORD-${randomUUID().toUpperCase()}`, type: input.type, status, tableSessionId, visitId: visit?.id, seatingReference: visit?.seatingReference ?? input.seatingReference ?? null, createdById: actor.userId, customerName: visit?.customerName ?? input.customerName, customerPhone: visit?.customerPhone ?? input.customerPhone, taxRateSnapshot, ...orderTotals(items, taxRateSnapshot), items: { create: items }, statusHistory: { create: { status, changedById: actor.userId } } },
          include: listInclude,
        });
        if (visit) await tx.customerVisit.update({ where: { id: visit.id }, data: { updatedAt: now } });
        if (status === 'SUBMITTED') {
          const ticket = await createKitchenTicket(tx, created);
          created.kitchenTickets.push(ticket);
        } else {
          await tx.outboxEvent.create({ data: { type: 'order.awaiting_payment', payload: { shopId, orderId: created.id } } });
        }
        await tx.auditLog.create({ data: { shopId, actorId: actor.userId, module: 'ORDERS', action: 'ORDER_CREATED', resourceType: 'order', resourceId: created.id, requestId, afterJson: { orderNumber: created.orderNumber, total: created.total.toString(), type: created.type, status } } });
        const result = publicOrder(created);
        await tx.idempotencyKey.update({ where: { key }, data: { resultJson: JSON.parse(JSON.stringify(result)) } });
        return result;
      }, readCommitted);
      ok(res, order, 201);
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const raced = await replay(key, fingerprint);
      if (!raced) throw error;
      ok(res, raced);
    }
  } catch (error) { next(error); }
});

function lineSnapshot(item: OrderItem) {
  return { id: item.id, menuItemId: item.menuItemId, name: item.nameSnapshot, quantity: item.quantity, unitPrice: item.unitPrice.toString(), lineTotal: item.lineTotal.toString(), instructions: item.instructions };
}

ordersRouter.patch('/:shopId/:orderId', requireRole('WAITER', 'CASHIER', 'MANAGER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = editSchema.parse(req.body);
    const { shopId, orderId } = params;
    const actor = req.auth!;
    const suppliedKey = req.headers['idempotency-key'];
    if (typeof suppliedKey !== 'string' || suppliedKey.length < 8 || suppliedKey.length > 200) throw new ApiError(400, 'An idempotency key is required', 'IDEMPOTENCY_REQUIRED');
    const key = hash([editScope, shopId, actor.userId, orderId, suppliedKey]);
    const fingerprint = hash(input);
    const previous = await replay(key, fingerprint);
    if (previous) { ok(res, previous); return; }
    try {
      const updated = await prisma.$transaction(async (tx) => {
      await tx.idempotencyKey.create({ data: { key, scope: editScope, actorId: actor.userId, shopId, fingerprint, expiresAt: new Date(Date.now() + 86_400_000) } });
      await lockOrder(tx, shopId, orderId);
      const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: listInclude });
      if (actor.role === 'WAITER' && (order.type !== 'DINE_IN' || order.createdById !== actor.userId)) throw new ApiError(403, 'You cannot edit this order', 'ORDER_ROLE');
      if (actor.role === 'CASHIER' && (order.type !== 'TAKEAWAY' || order.createdById !== actor.userId)) throw new ApiError(403, 'You cannot edit this order', 'ORDER_ROLE');
      if (order.version !== input.version) throw new ApiError(409, 'The order changed. Refresh and retry.', 'OPTIMISTIC_CONFLICT');
      const editable = ['SUBMITTED', 'ACCEPTED', 'PREPARING', 'PARTIALLY_READY'].includes(order.status) || (order.type === 'TAKEAWAY' && order.status === 'AWAITING_PAYMENT');
      if (!editable || order.payments.length || await tx.invoice.count({ where: { orderId } })) throw new ApiError(409, 'This order can no longer be edited', 'ORDER_EDIT_NOT_ALLOWED');
      const unclaimed = new Map(order.items.map((item) => [item.id, item]));
      const lines = input.items.map((line) => ({ ...line, instructions: line.instructions || null, previous: undefined as OrderItem | undefined }));
      for (const line of lines) {
        if (!line.id) continue;
        const previous = unclaimed.get(line.id);
        if (!previous || previous.menuItemId !== line.menuItemId) throw new ApiError(400, 'An order line is invalid', 'ORDER_LINE_INVALID');
        line.previous = previous;
        unclaimed.delete(previous.id);
      }
      for (const line of lines) {
        if (line.previous) continue;
        const previous = [...unclaimed.values()].find((item) => item.menuItemId === line.menuItemId && item.quantity === line.quantity && item.instructions === line.instructions);
        if (!previous) continue;
        line.previous = previous;
        unclaimed.delete(previous.id);
      }
      for (const line of lines) {
        if (line.previous) continue;
        const previous = [...unclaimed.values()].find((item) => item.menuItemId === line.menuItemId);
        if (!previous) continue;
        line.previous = previous;
        unclaimed.delete(previous.id);
      }
      const menu = await availableMenu(tx, shopId, lines.filter((line) => !line.previous || line.quantity > line.previous.quantity).map((line) => line.menuItemId));
      const changes: Prisma.KitchenTicketItemUncheckedCreateWithoutTicketInput[] = [];
      const currentItems: OrderItem[] = [];
      for (const line of lines) {
        const previous = line.previous;
        if (!previous) {
          const menuItem = menu.get(line.menuItemId)!;
          const item = await tx.orderItem.create({ data: { orderId, menuItemId: menuItem.id, nameSnapshot: menuItem.name, quantity: line.quantity, unitPrice: menuItem.price, lineTotal: menuItem.price.mul(line.quantity), instructions: line.instructions } });
          currentItems.push(item);
          changes.push({ orderItemId: item.id, name: item.nameSnapshot, quantity: item.quantity, instructions: item.instructions, changeType: 'ADDED' });
        } else if (line.quantity !== previous.quantity || line.instructions !== previous.instructions) {
          const preparationStatus = line.quantity > previous.quantity || line.instructions !== previous.instructions ? 'PENDING' : previous.preparationStatus;
          const item = await tx.orderItem.update({ where: { id: previous.id }, data: { quantity: line.quantity, instructions: line.instructions, lineTotal: previous.unitPrice.mul(line.quantity), preparationStatus } });
          currentItems.push(item);
          changes.push({ orderItemId: previous.id, name: previous.nameSnapshot, quantity: item.quantity, previousQuantity: previous.quantity, instructions: item.instructions, previousInstructions: previous.instructions, status: preparationStatus, changeType: 'CHANGED' });
        } else {
          currentItems.push(previous);
        }
      }
      for (const removed of unclaimed.values()) {
        changes.push({ orderItemId: removed.id, name: removed.nameSnapshot, quantity: removed.quantity, instructions: removed.instructions, status: 'CANCELLED', changeType: 'REMOVED' });
      }
      if (!changes.length) {
        const result = publicOrder(order);
        await tx.idempotencyKey.update({ where: { key }, data: { resultJson: JSON.parse(JSON.stringify(result)) } });
        return result;
      }
      await tx.orderItem.deleteMany({ where: { orderId, id: { in: [...unclaimed.keys()] } } });
      const before = order.items.map(lineSnapshot);
      const after = currentItems.map(lineSnapshot);
      const revisionNumber = order.version + 1;
      const taxRateSnapshot = order.taxRateSnapshot ?? (order.subtotal.isZero() ? new Prisma.Decimal(0) : order.tax.div(order.subtotal).times(100).toDecimalPlaces(6));
      const status = order.status === 'AWAITING_PAYMENT' ? 'AWAITING_PAYMENT' : 'SUBMITTED';
      const value = await tx.order.update({
        where: { id: orderId },
        data: { version: revisionNumber, status, taxRateSnapshot, ...orderTotals(currentItems, taxRateSnapshot), ...(status !== order.status ? { statusHistory: { create: { status, changedById: actor.userId } } } : {}) },
        include: listInclude,
      });
      await tx.orderRevision.create({ data: { orderId, revisionNumber, editedById: actor.userId, reason: input.reason, beforeJson: before, afterJson: after } });
      if (status !== 'AWAITING_PAYMENT') value.kitchenTickets = [await createKitchenTicket(tx, value, changes)];
      await tx.auditLog.create({ data: { shopId, actorId: actor.userId, module: 'ORDERS', action: 'ORDER_EDITED', resourceType: 'order', resourceId: orderId, requestId: String(req.headers['x-request-id']), reason: input.reason, beforeJson: before, afterJson: after } });
      const result = publicOrder(value);
      await tx.idempotencyKey.update({ where: { key }, data: { resultJson: JSON.parse(JSON.stringify(result)) } });
      return result;
      }, readCommitted);
      ok(res, updated);
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const raced = await replay(key, fingerprint);
      if (!raced) throw error;
      ok(res, raced);
    }
  } catch (error) { next(error); }
});

const statusSchema = z.object({ status: z.enum(['CANCELLED', 'SERVED', 'COMPLETED']), reason: z.string().trim().min(3).max(300).optional() });
ordersRouter.post('/:shopId/:orderId/status', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = statusSchema.parse(req.body);
    const { shopId, orderId } = params;
    const actor = req.auth!;
    if (input.status === 'CANCELLED' && !input.reason) throw new ApiError(400, 'A cancellation reason is required', 'REASON_REQUIRED');
    const updated = await prisma.$transaction(async (tx) => {
      await lockOrder(tx, shopId, orderId);
      const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { payments: collectedPaymentSelection, items: true } });
      assertServiceTransition(order, input.status, actor.role, actor.userId, isFullyFunded(order), order.confirmedTotal?.gt(0) ?? (order.payments.length > 0));
      const value = await tx.order.update({ where: { id: orderId }, data: { status: input.status, statusHistory: { create: { status: input.status, changedById: actor.userId } } } });
      if (input.status === 'COMPLETED') await recognizeSale(tx, order, actor.userId, value.updatedAt);
      if (input.status === 'CANCELLED') {
        await tx.kitchenTicket.updateMany({ where: { orderId }, data: { status: 'CANCELLED' } });
        await tx.printJob.updateMany({ where: { ticket: { orderId }, status: 'PENDING', claimedAt: null }, data: { status: 'CANCELLED' } });
        await finishTableSession(tx, order.tableSessionId, shopId);
      }
      await tx.outboxEvent.create({ data: { type: input.status === 'CANCELLED' ? 'order.cancelled' : 'order.updated', payload: { shopId, orderId, status: input.status } } });
      await tx.auditLog.create({ data: { shopId, actorId: actor.userId, module: 'ORDERS', action: `ORDER_${input.status}`, resourceType: 'order', resourceId: orderId, requestId: String(req.headers['x-request-id']), reason: input.reason, beforeJson: { status: order.status }, afterJson: { status: input.status } } });
      return publicOrder({ ...value, payments: order.payments });
    }, readCommitted);
    ok(res, updated);
  } catch (error) { next(error); }
});

ordersRouter.post('/:shopId/tables/:tableId/cleaned', requireRole('WAITER', 'MANAGER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const { shopId, tableId } = params;
    const table = await prisma.$transaction(async (tx) => {
      const value = await markTableCleaned(tx, shopId, tableId);
      await tx.auditLog.create({ data: { shopId, actorId: req.auth!.userId, module: 'TABLES', action: 'TABLE_CLEANED', resourceType: 'restaurant_table', resourceId: tableId, requestId: String(req.headers['x-request-id']), beforeJson: { status: 'CLEANING' }, afterJson: { status: 'AVAILABLE' } } });
      await tx.outboxEvent.create({ data: { type: 'table.updated', payload: { shopId, tableId, status: 'AVAILABLE' } } });
      return value;
    }, readCommitted);
    ok(res, table);
  } catch (error) { next(error); }
});
