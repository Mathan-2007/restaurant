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

export const operationsRouter = Router();
operationsRouter.use(requireAuth);
operationsRouter.use(cashierRouter);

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
    members: { some: { userId, status: { not: 'COMPLETED' } } },
    status: { notIn: ['COMPLETED', 'CANCELLED', 'AWAITING_APPROVAL', 'REJECTED'] },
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
    if (!count) throw new ApiError(404, 'Task not found or not open for evidence', 'TASK_NOT_FOUND');
    next();
  } catch (error) { next(error); }
}, evidenceUpload.array('photos', 10), async (req, res, next) => {
  const files = (req.files as Express.Multer.File[]) || [];
  try {
    const params = routeParams(req);
    if (!files.length || !(await Promise.all(files.map(matchesImageHeader))).every(Boolean)) {
      throw new ApiError(400, 'Choose valid JPEG, PNG or WebP photos', 'PHOTO_INVALID');
    }
    await prisma.$transaction(async (tx) => {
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
    });
    ok(res, { uploaded: files.length }, 201);
  } catch (error) {
    await Promise.allSettled(files.map((file) => unlink(file.path)));
    next(error);
  }
});

operationsRouter.post('/:shopId/preparation', requireRole('MANAGER', 'KITCHEN_STAFF'), requireShop, async (req, res, next) => {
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

operationsRouter.get('/:shopId/remaining-food', requireRole('MANAGER', 'KITCHEN_STAFF'), requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    const { page } = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1) }).parse(req.query);
    const where = { shopId, recordedById: req.auth!.role === 'KITCHEN_STAFF' ? req.auth!.userId : undefined };
    const [records, menu] = await Promise.all([
      prisma.remainingFoodRecord.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * 25, take: 26 }),
      prisma.menuItem.findMany({ where: { category: { shopId } }, select: { id: true, name: true, active: true }, orderBy: { name: 'asc' } }),
    ]);
    ok(res, { records: records.slice(0, 25), hasMore: records.length > 25, menu });
  } catch (error) { next(error); }
});

operationsRouter.post('/:shopId/remaining-food', requireRole('MANAGER', 'KITCHEN_STAFF', 'WAITER', 'CASHIER'), requireShop, async (req, res, next) => {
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
