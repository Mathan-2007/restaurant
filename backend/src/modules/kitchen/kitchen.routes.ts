import { routeParams } from '../../utils/routeParams.js';
import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { requireAuth, requireRole, requireShop } from '../../middleware/auth.js';
import { ApiError, ok } from '../../utils/api.js';

import { canTransitionTicket, enqueueKitchenPrint, lockOrder } from '../orders/orderWorkflow.js';

export const kitchenRouter = Router();
kitchenRouter.use(requireAuth, requireRole('KITCHEN_STAFF', 'MANAGER'));

kitchenRouter.get('/:shopId/tickets', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    if (req.auth!.role === 'KITCHEN_STAFF') {
      const active = await activeKitchenTask(prisma, params.shopId, req.auth!.userId, new Date());
      if (!active) throw new ApiError(403, 'Kitchen access requires an active kitchen service task', 'KITCHEN_SERVICE_REQUIRED');
    }
    const tickets = await prisma.kitchenTicket.findMany({ where: { shopId: params.shopId }, include: { order: { include: { items: true, createdBy: { select: { fullName: true } } } }, items: true }, orderBy: { createdAt: 'desc' }, take: 100 });
    ok(res, tickets);
  } catch (error) { next(error); }
});

kitchenRouter.post('/:shopId/tickets/:ticketId/status', requireRole('KITCHEN_STAFF'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = z.object({ status: z.enum(['ACCEPTED', 'PREPARING', 'READY']) }).parse(req.body);
    const ticket = await prisma.kitchenTicket.findFirst({ where: { id: params.ticketId, shopId: params.shopId } });
    if (!ticket) throw new ApiError(404, 'Kitchen ticket not found', 'TICKET_NOT_FOUND');
    const active = await activeKitchenTask(prisma, params.shopId, req.auth!.userId, new Date());
    if (!active) throw new ApiError(403, 'Kitchen access requires an active kitchen service task', 'KITCHEN_SERVICE_REQUIRED');
    const updated = await prisma.$transaction(async (tx) => {
      await lockOrder(tx, ticket.shopId, ticket.orderId);
      const [order, latest] = await Promise.all([
        tx.order.findUniqueOrThrow({ where: { id: ticket.orderId } }),
        tx.kitchenTicket.findFirst({ where: { orderId: ticket.orderId, shopId: ticket.shopId }, orderBy: [{ revisionNumber: 'desc' }, { createdAt: 'desc' }] }),
      ]);
      if (latest?.id !== ticket.id || latest.revisionNumber !== order.version) throw new ApiError(409, 'Open the latest kitchen ticket', 'TICKET_OUTDATED');
      if (['AWAITING_PAYMENT', 'PAID', 'SERVED', 'COMPLETED', 'CANCELLED'].includes(order.status)) throw new ApiError(409, 'The order is unavailable for kitchen updates', 'TICKET_CLOSED');
      if (latest.status === input.status) return latest;
      if (!canTransitionTicket(latest.status, input.status)) throw new ApiError(409, 'This kitchen status transition is unavailable', 'TICKET_STATUS_INVALID');
      const value = await tx.kitchenTicket.update({ where: { id: ticket.id }, data: { status: input.status } });
      if (input.status === 'PREPARING') await tx.orderItem.updateMany({ where: { orderId: order.id, preparationStatus: 'PENDING' }, data: { preparationStatus: 'PREPARING' } });
      if (input.status === 'READY') {
        await tx.kitchenTicketItem.updateMany({ where: { ticketId: ticket.id, changeType: { not: 'REMOVED' } }, data: { status: 'READY' } });
        await tx.orderItem.updateMany({ where: { orderId: order.id }, data: { preparationStatus: 'READY' } });
      }
      await tx.order.update({ where: { id: ticket.orderId }, data: { status: input.status } });
      await tx.orderStatusHistory.create({ data: { orderId: ticket.orderId, status: input.status, changedById: req.auth!.userId } });
      await tx.auditLog.create({ data: { shopId: ticket.shopId, actorId: req.auth!.userId, module: 'KITCHEN', action: 'TICKET_STATUS_CHANGED', resourceType: 'kitchen_ticket', resourceId: ticket.id, requestId: String(req.headers['x-request-id']), beforeJson: { status: latest.status }, afterJson: input } });
      await tx.outboxEvent.create({ data: { type: input.status === 'READY' ? 'kitchen.order.ready' : 'kitchen.ticket.updated', payload: { shopId: ticket.shopId, ticketId: ticket.id, orderId: ticket.orderId, status: input.status } } });
      return value;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    ok(res, updated);
  } catch (error) { next(error); }
});

kitchenRouter.post('/:shopId/tickets/:ticketId/items/:itemId/ready', requireRole('KITCHEN_STAFF'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const { shopId, ticketId, itemId } = params;
    const ticket = await prisma.kitchenTicket.findFirst({ where: { id: ticketId, shopId }, select: { orderId: true } });
    if (!ticket) throw new ApiError(404, 'Kitchen ticket not found', 'TICKET_NOT_FOUND');
    const active = await activeKitchenTask(prisma, shopId, req.auth!.userId, new Date());
    if (!active) throw new ApiError(403, 'Kitchen access requires an active kitchen service task', 'KITCHEN_SERVICE_REQUIRED');
    const updated = await prisma.$transaction(async (tx) => {
      await lockOrder(tx, shopId, ticket.orderId);
      const order = await tx.order.findUniqueOrThrow({ where: { id: ticket.orderId } });
      const latest = await tx.kitchenTicket.findFirst({ where: { shopId, orderId: order.id }, orderBy: { revisionNumber: 'desc' } });
      if (latest?.id !== ticketId || latest.revisionNumber !== order.version) throw new ApiError(409, 'Open the latest kitchen ticket', 'TICKET_OUTDATED');
      if (!['PREPARING', 'PARTIALLY_READY'].includes(order.status) || !['PREPARING', 'PARTIALLY_READY'].includes(latest.status)) throw new ApiError(409, 'Start preparing the ticket before marking items ready', 'TICKET_STATUS_INVALID');
      const item = await tx.kitchenTicketItem.findFirst({ where: { id: itemId, ticketId, changeType: { not: 'REMOVED' } } });
      if (!item) throw new ApiError(404, 'Kitchen item not found', 'KITCHEN_ITEM_NOT_FOUND');
      if (item.status === 'READY') return item;
      const value = await tx.kitchenTicketItem.update({ where: { id: itemId }, data: { status: 'READY' } });
      if (item.orderItemId) await tx.orderItem.updateMany({ where: { id: item.orderItemId, orderId: order.id }, data: { preparationStatus: 'READY' } });
      const remaining = await tx.orderItem.count({ where: { orderId: order.id, preparationStatus: { not: 'READY' } } });
      const status = remaining ? 'PARTIALLY_READY' : 'READY';
      await tx.kitchenTicket.update({ where: { id: ticketId }, data: { status } });
      if (status !== order.status) {
        await tx.order.update({ where: { id: order.id }, data: { status } });
        await tx.orderStatusHistory.create({ data: { orderId: order.id, status, changedById: req.auth!.userId } });
      }
      await tx.auditLog.create({ data: { shopId, actorId: req.auth!.userId, module: 'KITCHEN', action: 'KITCHEN_ITEM_READY', resourceType: 'kitchen_ticket_item', resourceId: itemId, requestId: String(req.headers['x-request-id']), afterJson: { ticketId, status } } });
      await tx.outboxEvent.create({ data: { type: status === 'READY' ? 'kitchen.order.ready' : 'kitchen.ticket.updated', payload: { shopId, orderId: order.id, ticketId, status } } });
      return value;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    ok(res, updated);
  } catch (error) { next(error); }
});

kitchenRouter.post('/:shopId/tickets/:ticketId/print', requireRole('KITCHEN_STAFF'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const active = await activeKitchenTask(prisma, params.shopId, req.auth!.userId, new Date());
    if (!active) throw new ApiError(403, 'Kitchen access requires an active kitchen service task', 'KITCHEN_SERVICE_REQUIRED');
    const ticket = await prisma.kitchenTicket.findFirst({ where: { id: params.ticketId, shopId: params.shopId, order: { shopId: params.shopId } }, include: { order: { select: { orderNumber: true, type: true } }, items: true } });
    if (!ticket) throw new ApiError(404, 'Kitchen ticket not found', 'TICKET_NOT_FOUND');
    const job = await prisma.$transaction(async (tx) => {
      const queued = await enqueueKitchenPrint(tx, ticket, ticket.order);
      if (!queued) throw new ApiError(503, 'No active printer configured', 'PRINTER_NOT_CONFIGURED');
      await tx.auditLog.create({ data: { shopId: ticket.shopId, actorId: req.auth!.userId, module: 'KITCHEN', action: 'PRINT_REPRINT_REQUESTED', resourceType: 'print_job', resourceId: queued.id, requestId: String(req.headers['x-request-id']), afterJson: { ticketId: ticket.id, revision: ticket.revisionNumber } } });
      return { id: queued.id, status: queued.status };
    });
    ok(res, job, 201);
  } catch (error) { next(error); }
});

kitchenRouter.get('/:shopId/print-jobs', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const items = await prisma.printJob.findMany({
      where: { shopId: params.shopId, printer: { shopId: params.shopId }, ticket: { shopId: params.shopId } },
      select: { id: true, ticketId: true, status: true, attempts: true, createdAt: true, lastAttemptAt: true, bridgeAcknowledgedAt: true, printer: { select: { name: true, active: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    ok(res, items.map(({ status, bridgeAcknowledgedAt, ...item }) => ({
      ...item, status: status === 'PRINTED' && !bridgeAcknowledgedAt ? 'UNVERIFIED' : status,
      deliveredAt: status === 'PRINTED' ? bridgeAcknowledgedAt : null,
    })));
  } catch (error) { next(error); }
});

kitchenRouter.post('/:shopId/print-jobs/:jobId/retry', requireRole('KITCHEN_STAFF'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const { shopId, jobId } = params;
    await prisma.$transaction(async (tx) => {
      const result = await tx.printJob.updateMany({ where: { shopId, id: jobId, status: 'FAILED', printer: { shopId, active: true }, ticket: { shopId } }, data: { status: 'PENDING', attempts: 0, claimedAt: null, lastError: null } });
      if (!result.count) throw new ApiError(409, 'Only failed jobs with an active printer can be retried', 'PRINT_RETRY_UNAVAILABLE');
      await tx.auditLog.create({ data: { shopId, actorId: req.auth!.userId, module: 'KITCHEN', action: 'PRINT_RETRY_REQUESTED', resourceType: 'print_job', resourceId: jobId, requestId: String(req.headers['x-request-id']) } });
    });
    ok(res, { queued: true });
  } catch (error) { next(error); }
});

kitchenRouter.post('/:shopId/tickets/:ticketId/acknowledge', requireRole('KITCHEN_STAFF'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = z.object({ revisionNumber: z.number().int().positive() }).strict().parse(req.body);
    const active = await activeKitchenTask(prisma, params.shopId, req.auth!.userId, new Date());
    if (!active) throw new ApiError(403, 'Kitchen access requires an active kitchen service task', 'KITCHEN_SERVICE_REQUIRED');
    const acknowledged = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM KitchenTicket WHERE id = ${params.ticketId} AND shopId = ${params.shopId} FOR UPDATE`;
      const ticket = await tx.kitchenTicket.findFirst({ where: { id: params.ticketId, shopId: params.shopId }, include: { order: { select: { id: true, version: true } } } });
      if (!ticket) throw new ApiError(404, 'Kitchen ticket not found', 'TICKET_NOT_FOUND');
      if (input.revisionNumber !== ticket.revisionNumber || input.revisionNumber !== ticket.order.version) throw new ApiError(409, 'This revision is outdated', 'KITCHEN_REVISION_OUTDATED');
      if (ticket.acknowledgedRevision === input.revisionNumber) return ticket;
      const value = await tx.kitchenTicket.update({ where: { id: ticket.id }, data: { status: ticket.status === 'EDITED' ? 'ACCEPTED' : ticket.status, acknowledgedRevision: input.revisionNumber, acknowledgedById: req.auth!.userId, acknowledgedAt: new Date() } });
      await tx.auditLog.create({ data: { shopId: params.shopId, actorId: req.auth!.userId, module: 'KITCHEN', action: 'KITCHEN_REVISION_ACKNOWLEDGED', resourceType: 'kitchen_ticket', resourceId: ticket.id, requestId: String(req.headers['x-request-id']), afterJson: { revisionNumber: input.revisionNumber } } });
      await tx.outboxEvent.create({ data: { type: 'kitchen.revision.acknowledged', payload: { shopId: params.shopId, ticketId: ticket.id, orderId: ticket.orderId, revisionNumber: input.revisionNumber } } });
      return value;
    });
    ok(res, acknowledged);
  } catch (error) { next(error); }
});

async function activeKitchenTask(tx: any, shopId: string, userId: string, now: Date) {
  return tx.taskAssignment.findFirst({
    where: {
      shopId,
      operationalType: { in: ['KITCHEN_OPERATIONS', 'SERVICE_SHIFT'] },
      status: { in: ['SCHEDULED', 'AVAILABLE', 'IN_PROGRESS'] },
      scheduledStart: { lte: now },
      scheduledEnd: { gt: now },
      members: { some: { userId, status: { in: ['SCHEDULED', 'AVAILABLE', 'IN_PROGRESS'] } } },
    },
    select: { id: true },
  });
}
