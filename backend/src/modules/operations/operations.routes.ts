import { routeParams } from '../../utils/routeParams.js';
import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import { open, unlink } from 'node:fs/promises';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { requireAuth, requireRole, requireShop } from '../../middleware/auth.js';
import { ApiError, ok } from '../../utils/api.js';
import PDFDocument from 'pdfkit';
import { finishTableSession, lockOrder, openOrderTableSession } from '../orders/orderWorkflow.js';
import { cashierRouter } from './cashier.routes.js';
import { csvCell } from '../../utils/csv.js';
import { recognizedSales, salesPeriod } from '../reports/salesScope.js';
import { lockStock, stockItem } from '../accounting/stock.js';
import { completeOutletSale } from '../orders/outletSale.js';

export const operationsRouter = Router();
operationsRouter.use(requireAuth);
operationsRouter.use(cashierRouter);
// Uses TASKS UPDATE permission; no general ORDERS or PAYMENTS access for Outlet.
operationsRouter.post('/:shopId/tasks/:taskId/complete-outlet-sale', requireRole('OUTLET'), requireShop, completeOutletSale);

const reservationSchema = z.object({ tableId: z.string().min(1), customerName: z.string().trim().min(2).max(100), phone: z.string().trim().max(20).optional(), partySize: z.number().int().min(1).max(40), reservedAt: z.coerce.date(), notes: z.string().max(500).optional() });
operationsRouter.post('/:shopId/reservations', requireRole('MANAGER', 'WAITER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = reservationSchema.parse(req.body);
    const table = await prisma.restaurantTable.findFirst({ where: { id: input.tableId, shopId: params.shopId, active: true } });
    if (!table) throw new ApiError(404, 'Table not found', 'TABLE_NOT_FOUND');
    const conflict = await prisma.tableReservation.findFirst({ where: { shopId: params.shopId, tableId: table.id, status: 'RESERVED', reservedAt: { gte: new Date(input.reservedAt.getTime() - 90 * 60000), lte: new Date(input.reservedAt.getTime() + 90 * 60000) } } });
    if (conflict) throw new ApiError(409, 'Table is reserved for that period', 'TABLE_RESERVED');
    const reservation = await prisma.$transaction(async (tx) => {
      const value = await tx.tableReservation.create({ data: { shopId: params.shopId, tableId: table.id, customerName: input.customerName, phone: input.phone, partySize: input.partySize, reservedAt: input.reservedAt, notes: input.notes, createdById: req.auth!.userId } });
      await tx.auditLog.create({ data: { shopId: params.shopId, actorId: req.auth!.userId, action: 'TABLE_RESERVED', resourceType: 'reservation', resourceId: value.id, requestId: String(req.headers['x-request-id']), afterJson: input } });
      return value;
    });
    ok(res, reservation, 201);
  } catch (error) { next(error); }
});
operationsRouter.get('/:shopId/reservations', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req); ok(res, await prisma.tableReservation.findMany({ where: { shopId: params.shopId }, orderBy: { reservedAt: 'asc' } })); } catch (error) { next(error); }
});
operationsRouter.post('/:shopId/reservations/:reservationId/status', requireRole('MANAGER', 'WAITER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = z.object({ status: z.enum(['RESERVED', 'SEATED', 'CANCELLED', 'NO_SHOW']) }).parse(req.body);
    const reservation = await prisma.tableReservation.findFirst({ where: { id: params.reservationId, shopId: params.shopId } });
    if (!reservation) throw new ApiError(404, 'Reservation not found', 'RESERVATION_NOT_FOUND');
    const updated = await prisma.$transaction(async (tx) => {
      const value = await tx.tableReservation.update({ where: { id: reservation.id }, data: { status: input.status } });
      await tx.auditLog.create({ data: { shopId: params.shopId, actorId: req.auth!.userId, action: 'RESERVATION_STATUS_UPDATED', resourceType: 'reservation', resourceId: reservation.id, requestId: String(req.headers['x-request-id']), beforeJson: reservation, afterJson: input } });
      return value;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

operationsRouter.post('/:shopId/waiting', requireRole('MANAGER', 'WAITER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = z.object({ customerName: z.string().trim().max(100).optional(), phone: z.string().trim().max(20).optional(), partySize: z.number().int().min(1).max(40) }).parse(req.body);
    const entry = await prisma.waitingQueueEntry.create({ data: { shopId: params.shopId, customerName: input.customerName, phone: input.phone, partySize: input.partySize, createdById: req.auth!.userId } });
    ok(res, entry, 201);
  } catch (error) { next(error); }
});
operationsRouter.get('/:shopId/waiting', requireRole('MANAGER', 'WAITER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req); ok(res, await prisma.waitingQueueEntry.findMany({ where: { shopId: params.shopId, status: { in: ['WAITING', 'CALLED'] } }, orderBy: { createdAt: 'asc' } })); } catch (error) { next(error); }
});
operationsRouter.post('/:shopId/waiting/:entryId/status', requireRole('MANAGER', 'WAITER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = z.object({ status: z.enum(['WAITING', 'CALLED', 'SEATED', 'CANCELLED']), tableId: z.string().optional() }).parse(req.body);
    const shopId = params.shopId;
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM WaitingQueueEntry WHERE id = ${params.entryId} AND shopId = ${shopId} FOR UPDATE`;
      const entry = await tx.waitingQueueEntry.findFirst({ where: { id: params.entryId, shopId } });
      if (!entry) throw new ApiError(404, 'Queue entry not found', 'QUEUE_ENTRY_NOT_FOUND');
      if (!['WAITING', 'CALLED'].includes(entry.status)) throw new ApiError(409, 'Queue entry is closed', 'QUEUE_ENTRY_CLOSED');
      if (input.status === 'SEATED') {
        if (!input.tableId) throw new ApiError(400, 'Select a table', 'TABLE_REQUIRED');
        const claimed = await tx.restaurantTable.updateMany({ where: { id: input.tableId, shopId, active: true, status: 'AVAILABLE', capacity: { gte: entry.partySize } }, data: { status: 'OCCUPIED' } });
        if (!claimed.count) throw new ApiError(409, 'Select an available table with enough seats', 'TABLE_UNAVAILABLE');
      }
      const value = await tx.waitingQueueEntry.update({ where: { id: entry.id }, data: { status: input.status, seatedTableId: input.status === 'SEATED' ? input.tableId : null, calledAt: input.status === 'CALLED' ? new Date() : entry.calledAt, seatedAt: input.status === 'SEATED' ? new Date() : null } });
      await tx.auditLog.create({ data: { shopId, actorId: req.auth!.userId, module: 'OPERATIONS', action: 'WAITING_QUEUE_UPDATED', resourceType: 'waiting_queue', resourceId: entry.id, requestId: String(req.headers['x-request-id']), beforeJson: { status: entry.status }, afterJson: { status: value.status, tableId: value.seatedTableId } } });
      await tx.outboxEvent.create({ data: { type: 'table.updated', payload: { shopId } } });
      return value;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

operationsRouter.post('/:shopId/tables/:tableId/transfer', requireRole('MANAGER', 'WAITER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = z.object({ targetTableId: z.string().min(1), orderId: z.string().min(1) }).parse(req.body);
    const { shopId, tableId } = params;
    if (tableId === input.targetTableId) throw new ApiError(400, 'Select a different table', 'TABLE_UNAVAILABLE');
    await prisma.$transaction(async (tx) => {
      await lockOrder(tx, shopId, input.orderId);
      const order = await tx.order.findFirst({ where: { id: input.orderId, shopId, type: 'DINE_IN', tableSession: { active: true, tableId, table: { shopId } } } });
      if (!order) throw new ApiError(404, 'Order is not assigned to this table', 'ORDER_NOT_FOUND');
      if (['AWAITING_PAYMENT', 'PAID', 'COMPLETED', 'CANCELLED'].includes(order.status)) throw new ApiError(409, 'Billed and resolved orders cannot be transferred', 'ORDER_RESOLVED');
      const first = tableId < input.targetTableId ? tableId : input.targetTableId;
      const second = tableId < input.targetTableId ? input.targetTableId : tableId;
      await tx.$queryRaw`SELECT id FROM RestaurantTable WHERE id = ${first} AND shopId = ${shopId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM RestaurantTable WHERE id = ${second} AND shopId = ${shopId} FOR UPDATE`;
      const targetSession = await openOrderTableSession(tx, shopId, input.targetTableId);
      await tx.order.update({ where: { id: order.id }, data: { tableSessionId: targetSession } });
      await finishTableSession(tx, order.tableSessionId, shopId);
      await tx.outboxEvent.create({ data: { type: 'table.updated', payload: { shopId, orderId: order.id } } });
      await tx.auditLog.create({ data: { shopId, actorId: req.auth!.userId, module: 'OPERATIONS', action: 'TABLE_ORDER_TRANSFERRED', resourceType: 'order', resourceId: order.id, requestId: String(req.headers['x-request-id']), beforeJson: { sourceTableId: tableId }, afterJson: { targetTableId: input.targetTableId } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    ok(res, { transferred: true });
  } catch (error) { next(error); }
});

const evidenceRoot = path.resolve(process.cwd(), 'uploads/private');

const evidenceUpload = multer({
  dest: evidenceRoot,
  limits: { fileSize: 8 * 1024 * 1024, files: 10, fields: 0, parts: 11 },
  fileFilter: (_req, file, callback) => callback(null, ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)),
});

function openEvidenceTask(shopId: string, taskId: string, userId: string): Prisma.TaskAssignmentWhereInput {
  return {
    id: taskId, shopId, scheduledStart: { lte: new Date() }, scheduledEnd: { gt: new Date() },
    OR: [{ photoAllowed: true }, { photoRequired: true }],
    members: { some: { userId, status: { in: ['SCHEDULED', 'AVAILABLE', 'IN_PROGRESS', 'AWAITING_EVIDENCE'] } } },
    status: { in: ['SCHEDULED', 'AVAILABLE', 'IN_PROGRESS', 'AWAITING_EVIDENCE'] },
  };
}

async function matchesImageHeader(file: Express.Multer.File) {
  if (file.size < 16) return false;
  const handle = await open(file.path, 'r');
  try {
    const header = Buffer.alloc(16);
    await handle.read(header, 0, header.length, 0);
    if (file.mimetype === 'image/jpeg') return header.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
    if (file.mimetype === 'image/png') return header.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) && header.toString('ascii', 12, 16) === 'IHDR';
    return header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP' && header.readUInt32LE(4) === file.size - 8;
  } finally {
    await handle.close();
  }
}

operationsRouter.post('/:shopId/tasks/:taskId/photo', requireShop, async (req, _res, next) => {
  try {
    const { shopId, taskId } = routeParams(req);
    const count = await prisma.taskAssignment.count({ where: openEvidenceTask(shopId, taskId, req.auth!.userId) });
    if (!count) {
      const task = await prisma.taskAssignment.findFirst({
        where: {
          id: taskId,
          shopId,
          members: { some: { userId: req.auth!.userId } },
        },
        include: {
          members: {
            where: { userId: req.auth!.userId },
          },
        },
      });

      if (!task)
        throw new ApiError(404, 'Task not found or not assigned to you', 'TASK_NOT_FOUND');

      const now = new Date();

      if (task.scheduledStart > now)
        throw new ApiError(409, 'This task has not started yet', 'TASK_NOT_STARTED');

      if (task.scheduledEnd <= now)
        throw new ApiError(409, 'Task deadline passed. Ask your manager to extend the task', 'TASK_DEADLINE_PASSED');

      if (!task.photoAllowed && !task.photoRequired)
        throw new ApiError(409, 'Photo evidence is not enabled for this task', 'PHOTO_NOT_ALLOWED');

      if (task.members.some(member => member.status === 'COMPLETED'))
        throw new ApiError(409, 'You have already completed this task', 'TASK_COMPLETED');

      throw new ApiError(409, 'Task is not open for evidence. Status: ' + task.status, 'TASK_NOT_OPEN');
    }
    next();
  } catch (error) { next(error); }
}, evidenceUpload.array('photos', 10), async (req, res, next) => {
  const files = (req.files as Express.Multer.File[]) || [];
  try {
    const params = routeParams(req);
    if (!files.length || !(await Promise.all(files.map(matchesImageHeader))).every(Boolean)) {
      throw new ApiError(400, 'Choose valid JPEG, PNG or WebP photos', 'PHOTO_INVALID');
    }
    const evidenceCount = await prisma.$transaction(async (tx) => {
      const { shopId, taskId } = params;
      const userId = req.auth!.userId;
      await tx.$queryRaw`SELECT id FROM TaskAssignment WHERE id = ${taskId} AND shopId = ${shopId} FOR UPDATE`;
      const count = await tx.taskAssignment.count({ where: openEvidenceTask(shopId, taskId, userId) });
      if (!count) throw new ApiError(404, 'Task not found or not open for evidence', 'TASK_NOT_FOUND');
      const previous = await tx.taskPhotoEvidence.count({ where: { assignmentId: taskId, userId } });
      if (previous + files.length > 10) throw new ApiError(409, 'This task already has the maximum number of photos', 'PHOTO_LIMIT');
      await tx.taskPhotoEvidence.createMany({ data: files.map((file) => ({ assignmentId: taskId, userId, fileName: path.basename(file.path), mimeType: file.mimetype, fileSize: file.size, storagePath: file.path })) });
      await tx.auditLog.create({ data: { shopId, actorId: userId, module: 'TASKS', action: 'TASK_PHOTO_UPLOADED', resourceType: 'task', resourceId: taskId, requestId: String(req.headers['x-request-id']), afterJson: { count: files.length } } });
      await tx.outboxEvent.create({ data: { type: 'task.updated', payload: { shopId, taskId } } });
      return previous + files.length;
    });
    ok(res, { uploaded: files.length, evidenceCount }, 201);
  } catch (error) {
    await Promise.allSettled(files.map((file) => unlink(file.path)));
    next(error);
  }
});

operationsRouter.post('/:shopId/preparation', requireRole('KITCHEN_STAFF'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = z.object({ menuItemId: z.string().min(1), planned: z.string().regex(/^\d+(\.\d{1,3})?$/), actual: z.string().regex(/^\d+(\.\d{1,3})?$/), wasted: z.string().regex(/^\d+(\.\d{1,3})?$/).default('0'), startedAt: z.coerce.date().optional(), completedAt: z.coerce.date().optional(), notes: z.string().max(1000).optional() }).parse(req.body);
    const record = await prisma.$transaction(async (tx) => {
      if (!await tx.menuItem.count({ where: { id: input.menuItemId, category: { shopId: params.shopId } } })) throw new ApiError(404, 'Menu item not found at this branch', 'MENU_ITEM_NOT_FOUND');
      const value = await tx.foodPreparationRecord.create({ data: { shopId: params.shopId, menuItemId: input.menuItemId, planned: input.planned, actual: input.actual, wasted: input.wasted, startedAt: input.startedAt, completedAt: input.completedAt, notes: input.notes } });
      await tx.auditLog.create({ data: { shopId: params.shopId, actorId: req.auth!.userId, action: 'FOOD_PREPARATION_RECORDED', resourceType: 'food_preparation', resourceId: value.id, requestId: String(req.headers['x-request-id']), afterJson: input } });
      return value;
    });
    ok(res, record, 201);
  } catch (error) { next(error); }
});

const portionQuantity = z.string().regex(/^\d{1,9}(\.\d{1,3})?$/);

operationsRouter.get('/:shopId/remaining-food', requireRole('MANAGER', 'KITCHEN_STAFF', 'WAITER', 'CASHIER', 'OUTLET'), requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    const { page, date } = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.query);
    const where = { shopId, recordedById: ['ADMIN', 'MANAGER'].includes(req.auth!.role) ? undefined : req.auth!.userId };
    const shop = await prisma.shop.findUnique({ where: { id: shopId }, include: { settings: { select: { timezone: true } } } });
    const timezone = shop?.settings?.timezone ?? shop?.timezone ?? 'Asia/Kolkata';
    const dateKey = date ?? new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const parts = dateKey.split('-').map(Number);
    const localStart = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    const next = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + 1));
    const toUtc = (value: Date) => {
      const target = value.getTime();
      let guess = target;
      for (let i = 0; i < 3; i++) {
        const formatted = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(guess));
        const p = Object.fromEntries(formatted.map((part) => [part.type, part.value]));
        const represented = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
        guess += target - represented;
      }
      return new Date(guess);
    };
    const rangeStart = toUtc(localStart);
    const rangeEnd = toUtc(next);
    const [records, menu] = await Promise.all([
      prisma.remainingFoodRecord.findMany({ where: { ...where, createdAt: { gte: rangeStart, lt: rangeEnd } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * 25, take: 26 }),
      prisma.menuItem.findMany({ where: { category: { shopId } }, select: { id: true, name: true, active: true, imageUrl: true }, orderBy: { name: 'asc' } }),
    ]);
    const submitters = await prisma.user.findMany({ where: { id: { in: [...new Set(records.map((record) => record.recordedById))] } }, select: { id: true, fullName: true } });
    const submitterMap = new Map(submitters.map((submitter) => [submitter.id, submitter.fullName]));
    const menuMap = new Map(menu.map((item) => [item.id, item]));
    const enriched = records.slice(0, 25).map((record) => ({ ...record, menuItem: record.menuItemId ? menuMap.get(record.menuItemId) ?? null : null, submittedByName: submitterMap.get(record.recordedById) ?? 'Unknown employee' }));
    ok(res, { records: enriched, hasMore: records.length > 25, menu, date: dateKey, timezone, submitted: enriched.length > 0 });
  } catch (error) { next(error); }
});
operationsRouter.post('/:shopId/remaining-food', requireRole('KITCHEN_STAFF', 'WAITER', 'CASHIER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = z.object({ menuItemId: z.string().min(1).max(191), prepared: portionQuantity, sold: portionQuantity, wasted: portionQuantity, actual: portionQuantity }).strict().parse(req.body);
    const expected = new Prisma.Decimal(input.prepared).minus(input.sold).minus(input.wasted);
    const discrepancy = new Prisma.Decimal(input.actual).minus(expected);
    if (expected.lt(0)) throw new ApiError(400, 'Sold and wasted quantities exceed preparation', 'FOOD_QUANTITY');
    const record = await prisma.$transaction(async (tx) => {
      if (!await tx.menuItem.count({ where: { id: input.menuItemId, category: { shopId: params.shopId } } })) throw new ApiError(404, 'Menu item not found at this branch', 'MENU_ITEM_NOT_FOUND');
      const value = await tx.remainingFoodRecord.create({ data: { shopId: params.shopId, menuItemId: input.menuItemId, expected: expected.toFixed(3), actual: input.actual, discrepancy: discrepancy.toFixed(3), recordedById: req.auth!.userId, reviewStatus: 'PENDING' } });
      if (!discrepancy.isZero()) await tx.notification.create({ data: { shopId: params.shopId, type: 'FOOD_QUANTITY_DISCREPANCY', title: 'Remaining food discrepancy', body: `Recorded discrepancy: ${discrepancy.toFixed(3)} portions`, deepLink: '/inventory' } });
      await tx.auditLog.create({ data: { shopId: params.shopId, actorId: req.auth!.userId, action: 'REMAINING_FOOD_REPORTED', module: 'INVENTORY', resourceType: 'remaining_food', resourceId: value.id, requestId: String(req.headers['x-request-id']), afterJson: { ...input, expected: expected.toFixed(3), discrepancy: discrepancy.toFixed(3) } } });
      return value;
    });
    ok(res, record, 201);
  } catch (error) { next(error); }
});
operationsRouter.post('/:shopId/remaining-food/:reportId/review', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const { shopId, reportId } = routeParams(req);
    const input = z.discriminatedUnion('decision', [
      z.object({ decision: z.literal('APPROVED'), carryForward: portionQuantity, dispose: portionQuantity, reason: z.string().trim().min(5).max(500) }).strict(),
      z.object({ decision: z.literal('REJECTED'), reason: z.string().trim().min(5).max(500) }).strict(),
    ]).parse(req.body);
    const updated = await prisma.$transaction(async (tx) => {
      const record = await tx.remainingFoodRecord.findFirst({ where: { id: reportId, shopId } });
      if (!record) throw new ApiError(404, 'Remaining food report not found', 'FOOD_REPORT_NOT_FOUND');
      if (input.decision === 'APPROVED' && !new Prisma.Decimal(input.carryForward).plus(input.dispose).eq(record.actual)) {
        throw new ApiError(400, 'Carry-forward and disposal must add up to the counted portions', 'FOOD_DISPOSITION_TOTAL');
      }
      const update = { reviewStatus: input.decision, reviewedById: req.auth!.userId, reviewedAt: new Date(), reviewReason: input.reason,
        carryForward: input.decision === 'APPROVED' ? input.carryForward : null, dispose: input.decision === 'APPROVED' ? input.dispose : null };
      const result = await tx.remainingFoodRecord.updateMany({ where: { id: reportId, shopId, reviewStatus: 'PENDING' }, data: update });
      if (!result.count) throw new ApiError(409, 'Only a pending report can be reviewed', 'FOOD_REPORT_ALREADY_REVIEWED');
      await tx.auditLog.create({ data: { shopId, actorId: req.auth!.userId, action: `REMAINING_FOOD_${input.decision}`, module: 'INVENTORY', resourceType: 'remaining_food', resourceId: reportId,
        requestId: String(req.headers['x-request-id']), reason: input.reason, beforeJson: { reviewStatus: record.reviewStatus }, afterJson: { ...update, reviewedAt: update.reviewedAt.toISOString() } } });
      return { ...record, ...update };
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

operationsRouter.get('/:shopId/tasks/:taskId/photos/:photoId', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const supervisor = ['ADMIN', 'MANAGER'].includes(req.auth!.role);
    const photo = await prisma.taskPhotoEvidence.findFirst({
      where: { id: params.photoId, assignmentId: params.taskId, assignment: { shopId: params.shopId, ...(supervisor ? {} : { members: { some: { userId: req.auth!.userId } } }) } },
    });
    if (!photo || path.dirname(path.resolve(photo.storagePath)) !== evidenceRoot) throw new ApiError(404, 'Photo not found', 'PHOTO_NOT_FOUND');
    res.setHeader('Cache-Control', 'private, no-store');
    res.type(photo.mimeType);
    res.sendFile(path.basename(photo.storagePath), { root: evidenceRoot });
  } catch (error) { next(error); }
});

operationsRouter.get('/:shopId/reports/sales.csv', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    const period = salesPeriod(req.query.start, req.query.end);
    const orders = await prisma.order.findMany({ where: recognizedSales(shopId, period), select: { orderNumber: true, type: true, status: true, subtotal: true, tax: true, total: true, recognizedAt: true }, orderBy: [{ recognizedAt: 'asc' }, { id: 'asc' }], take: 5001 });
    if (orders.length > 5000) throw new ApiError(422, 'Narrow the sales export to 5,000 orders', 'SALES_EXPORT_TOO_LARGE');
    const sum = (key: 'subtotal' | 'tax' | 'total') => orders.reduce((total, order) => total.plus(order[key]), new Prisma.Decimal(0)).toFixed(2);
    const rows = [
      ['Branch', shopId], ['Start UTC', period.gte.toISOString()], ['End UTC', period.lte.toISOString()], ['Generated UTC', new Date().toISOString()],
      ['Orders', orders.length, 'Subtotal', sum('subtotal'), 'Tax', sum('tax'), 'Total', sum('total')],
      ['Order Number', 'Type', 'Status', 'Subtotal', 'Tax', 'Total', 'Recognized UTC'],
      ...orders.map((order) => [order.orderNumber, order.type, order.status, order.subtotal.toFixed(2), order.tax.toFixed(2), order.total.toFixed(2), order.recognizedAt!.toISOString()]),
    ];
    res.setHeader('Cache-Control', 'private, no-store');
    res.attachment('sales.csv').type('text/csv').send(rows.map((row) => row.map((value) => csvCell(String(value))).join(',')).join('\r\n'));
  } catch (error) { next(error); }
});
operationsRouter.get('/:shopId/invoices/:invoiceId/pdf', requireRole('CASHIER', 'MANAGER', 'WAITER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const invoice = await prisma.invoice.findFirst({ where: { id: params.invoiceId, shopId: params.shopId, ...(req.auth!.role === 'WAITER' ? { order: { type: 'DINE_IN' } } : {}) }, include: { order: { include: { items: true } } } });
    if (!invoice) throw new ApiError(404, 'Invoice not found', 'INVOICE_NOT_FOUND');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber}.pdf"`);
    const document = new PDFDocument({ margin: 48 });
    document.pipe(res);
    document.fontSize(18).text('RESTAURANT INVOICE', { align: 'center' });
    document.moveDown();
    document.fontSize(12).text(`Invoice: ${invoice.invoiceNumber}`);
    document.text(`Order: ${invoice.order.orderNumber}`);
    document.text(`Date: ${invoice.createdAt.toISOString()}`);
    document.moveDown();
    invoice.order.items.forEach((item) => document.text(`${item.quantity} x ${item.nameSnapshot}  ₹${item.lineTotal}`));
    document.moveDown();
    document.text(`Subtotal: ₹${invoice.subtotal}`);
    document.text(`Tax: ₹${invoice.tax}`);
    document.text(`Discount: ₹${invoice.discount}`);
    document.fontSize(14).text(`Total: ₹${invoice.total}`);
    document.end();
  } catch (error) { next(error); }
});

const stockCountSchema = z.object({
  counts: z.array(z.object({
    itemId: z.string().min(1).max(191).optional(),
    name: z.string().trim().min(1).max(160).optional(),
    unit: z.string().trim().min(1).max(20).optional(),
    quantity: z.string().regex(/^\d{1,9}(\.\d{1,3})?$/),
  }).refine((value) => value.itemId || (value.name && value.unit), 'Supply itemId or both name and unit')).max(500).optional().default([]),
  remainingFood: z.array(z.object({
    name: z.string().trim().min(1).max(160),
    unit: z.string().trim().min(1).max(20),
    quantity: z.string().regex(/^\d{1,9}(\.\d{1,3})?$/),
  })).max(500).optional().default([]),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  templateName: z.string().trim().min(2).max(120).optional(),
}).refine((value) => value.counts.length || value.remainingFood.length, 'Enter at least one stock or remaining-food quantity').strict();

operationsRouter.post('/:shopId/tasks/:taskId/stock-check', requireRole('KITCHEN_STAFF', 'WAITER', 'CASHIER', 'OUTLET'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = stockCountSchema.parse(req.body);
    const now = new Date();
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM TaskAssignment WHERE id = ${params.taskId} AND shopId = ${params.shopId} FOR UPDATE`;
      const task = await tx.taskAssignment.findFirst({
        where: { id: params.taskId, shopId: params.shopId, operationalType: 'STOCK_CHECK', ...(req.auth!.role !== 'MANAGER' ? { members: { some: { userId: req.auth!.userId } } } : {}) },
        include: { members: true, photoEvidence: { where: { userId: req.auth!.userId }, select: { id: true } } },
      });
      if (!task) throw new ApiError(404, 'Stock-check task not found or not assigned to you', 'TASK_NOT_FOUND');
      const member = task.members.find((row) => row.userId === req.auth!.userId);
      if (!member) throw new ApiError(403, 'Task is not assigned to you', 'TASK_NOT_ASSIGNED');
      if (['CANCELLED', 'REJECTED'].includes(task.status) || ['CANCELLED', 'REJECTED'].includes(member.status)) throw new ApiError(409, 'This stock-check assignment is cancelled', 'TASK_CANCELLED');
      if (['AWAITING_APPROVAL','OVERDUE'].includes(task.status) || ['AWAITING_APPROVAL','OVERDUE'].includes(member.status)) throw new ApiError(409, 'This stock check is closed', 'TASK_CLOSED');
      if (member.status === 'COMPLETED' || task.status === 'COMPLETED') throw new ApiError(409, 'This stock check is already completed', 'TASK_COMPLETED');
      if (task.scheduledStart > now) throw new ApiError(409, 'Stock check is not active yet', 'TASK_NOT_STARTED');
      if (task.scheduledEnd <= now) throw new ApiError(409, 'Task deadline passed; ask your manager to extend it', 'TASK_DEADLINE_PASSED');
      if (task.photoRequired && task.photoEvidence.length < Math.max(1, task.requiredPhotoCount)) throw new ApiError(400, 'Required photo evidence is missing', 'PHOTO_REQUIRED');

      let category = await tx.inventoryCategory.findFirst({ where: { shopId: params.shopId, name: 'Stock check items' } });
      if (!category) category = await tx.inventoryCategory.create({ data: { shopId: params.shopId, name: 'Stock check items' } });

      const normalizedCounts: Array<{ itemId: string; name: string; unit: string; quantity: string }> = [];
      for (const count of input.counts) {
        let item = count.itemId
          ? await tx.inventoryItem.findFirst({ where: { id: count.itemId, shopId: params.shopId } })
          : await tx.inventoryItem.findFirst({ where: { shopId: params.shopId, name: count.name } });
        if (!item && count.name && count.unit) {
          item = await tx.inventoryItem.create({ data: { shopId: params.shopId, categoryId: category.id, name: count.name, unit: count.unit, quantity: '0', stockValue: '0', minimum: '0' } });
        }
        if (!item) throw new ApiError(404, 'Stock item not found in this shop', 'STOCK_ITEM_NOT_FOUND');
        normalizedCounts.push({ itemId: item.id, name: item.name, unit: item.unit, quantity: count.quantity });
      }

      const ids = [...new Set(normalizedCounts.map((count) => count.itemId))];
      if (ids.length !== normalizedCounts.length) throw new ApiError(400, 'Each inventory item may appear only once', 'STOCK_CHECK_DUPLICATE');
      await lockStock(tx, ids);

      const records = [];
      for (const count of normalizedCounts) {
        const item = await stockItem(tx, params.shopId, count.itemId);
        const counted = new Prisma.Decimal(count.quantity);
        if (counted.gte('1000000000')) throw new ApiError(400, 'Stock quantity exceeds the supported limit', 'STOCK_LIMIT');
        const sourceId = `${params.taskId}:${item.id}:${req.auth!.userId}`;
        const previousMovement = await tx.inventoryTransaction.findFirst({ where: { itemId: item.id, sourceType: 'stock_check', sourceId } });
        if (previousMovement) throw new ApiError(409, 'This stock count was already submitted for the task', 'STOCK_CHECK_DUPLICATE');
        const previousValue = item.quantity.isZero() ? null : item.stockValue;
        const unitCost = previousValue && item.quantity.gt(0) ? previousValue.div(item.quantity) : null;
        const valueAfter = counted.isZero() ? new Prisma.Decimal(0) : unitCost ? unitCost.times(counted).toDecimalPlaces(2) : item.stockValue ?? null;
        await tx.inventoryItem.update({ where: { id: item.id }, data: { quantity: counted, stockValue: valueAfter } });
        const movement = await tx.inventoryTransaction.create({ data: { itemId: item.id, userId: req.auth!.userId, type: 'STOCK_CHECK', quantity: counted, balanceAfter: counted, unitCost: unitCost?.toDecimalPlaces(9) ?? null, movementCost: null, valueAfter, sourceType: 'stock_check', sourceId, note: `Fresh count submitted for task ${params.taskId}` } });
        await tx.auditLog.create({ data: { shopId: params.shopId, actorId: req.auth!.userId, module: 'INVENTORY', action: 'STOCK_COUNT_SUBMITTED', resourceType: 'inventory_transaction', resourceId: movement.id, requestId: String(req.headers['x-request-id']), beforeJson: { quantity: item.quantity.toString() }, afterJson: { quantity: counted.toString(), unit: item.unit } } });
        records.push({ itemId: item.id, name: item.name, unit: item.unit, counted: counted.toString(), transactionId: movement.id });
      }

      const shop = await tx.shop.findUnique({ where: { id: params.shopId }, include: { settings: { select: { timezone: true } } } });
      const timezone = shop?.settings?.timezone ?? shop?.timezone ?? 'Asia/Kolkata';
      const businessDate = input.businessDate ?? new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
      const remainingRecords = [];
      for (const food of input.remainingFood) {
        const quantity = new Prisma.Decimal(food.quantity);
        const record = await tx.remainingFoodRecord.create({ data: { shopId: params.shopId, taskId: params.taskId, menuItemId: null, nameSnapshot: food.name, unit: food.unit, businessDate, expected: quantity, actual: quantity, discrepancy: '0', recordedById: req.auth!.userId, reviewStatus: 'PENDING' } });
        await tx.auditLog.create({ data: { shopId: params.shopId, actorId: req.auth!.userId, module: 'INVENTORY', action: 'REMAINING_FOOD_REPORTED', resourceType: 'remaining_food', resourceId: record.id, requestId: String(req.headers['x-request-id']), afterJson: { taskId: params.taskId, businessDate, name: food.name, unit: food.unit, quantity: food.quantity } } });
        remainingRecords.push({ id: record.id, name: food.name, unit: food.unit, quantity: food.quantity });
      }

      if (input.templateName) {
        const stockItems = [...normalizedCounts.map((count) => ({ name: count.name, unit: count.unit })), ...input.remainingFood.map((food) => ({ name: food.name, unit: food.unit }))];
        const existingTemplate = await tx.taskTemplate.findFirst({ where: { shopId: params.shopId, title: input.templateName } });
        if (existingTemplate) await tx.taskTemplate.update({ where: { id: existingTemplate.id }, data: { stockItems } });
        else await tx.taskTemplate.create({ data: { shopId: params.shopId, title: input.templateName, operationalType: 'STOCK_CHECK', stockItems, recurrence: 'NONE' } });
      }

      const completingMember = task.members.find((row) => row.userId === req.auth!.userId);
      if (completingMember && completingMember.status !== 'COMPLETED') {
        await tx.taskAssignmentMember.update({ where: { id: completingMember.id }, data: { status: 'COMPLETED' } });
        await tx.taskCompletionRecord.create({ data: { assignmentId: task.id, shopId: params.shopId, userId: req.auth!.userId } });
        const remaining = task.members.some((row) => row.userId !== req.auth!.userId && row.status !== 'COMPLETED');
        await tx.taskAssignment.update({ where: { id: task.id }, data: { status: remaining ? 'IN_PROGRESS' : 'COMPLETED', completedAt: remaining ? null : now } });
      }

      await tx.outboxEvent.create({ data: { type: 'inventory.updated', payload: { shopId: params.shopId, taskId: params.taskId, stockCheck: true } } });
      await tx.outboxEvent.create({ data: { type: 'task.updated', payload: { shopId: params.shopId, taskId: params.taskId } } });
      if (remainingRecords.length) await tx.outboxEvent.create({ data: { type: 'notification.created', payload: { shopId: params.shopId } } });
      return { counts: records, remainingFood: remainingRecords };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    ok(res, { submitted: result.counts.length + result.remainingFood.length, ...result }, 201);
  } catch (error) { next(error); }
});
operationsRouter.get('/:shopId/tasks/:taskId/stock-check/history', requireRole('KITCHEN_STAFF', 'WAITER', 'CASHIER', 'MANAGER', 'OUTLET'), requireShop, async (req, res, next) => {
  try {
    const { shopId, taskId } = routeParams(req);
    const task = await prisma.taskAssignment.findFirst({
      where: { id: taskId, shopId, operationalType: 'STOCK_CHECK', ...(!['ADMIN', 'MANAGER'].includes(req.auth!.role) ? { members: { some: { userId: req.auth!.userId } } } : {}) },
      select: { id: true },
    });
    if (!task) throw new ApiError(404, 'Stock-check task not found or not assigned to you', 'TASK_NOT_FOUND');
    const [counts, remainingFood] = await Promise.all([
      prisma.inventoryTransaction.findMany({
        where: { item: { shopId }, type: 'STOCK_CHECK', sourceType: 'stock_check', sourceId: { contains: `${taskId}:` } },
        include: { item: { select: { id: true, name: true, unit: true } } },
        orderBy: { createdAt: 'desc' }, take: 500,
      }),
      prisma.remainingFoodRecord.findMany({ where: { shopId, taskId }, orderBy: { createdAt: 'desc' }, take: 500 }),
    ]);
    ok(res, { counts: counts.map((row) => ({ id: row.id, name: row.item.name, unit: row.item.unit, quantity: row.balanceAfter.toString(), counted: row.quantity.toString(), createdAt: row.createdAt })), remainingFood });
  } catch (error) { next(error); }
});
