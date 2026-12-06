import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { ApiError, ok } from '../../utils/api.js';
import { routeParams } from '../../utils/routeParams.js';
import { accounts, journal, zero } from '../accounting/journal.js';
import { recognizeSale } from '../accounting/sales.js';

const scope = 'outlet.sale.complete';
const money = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/);
const inputSchema = z.object({
  taxRate: z.string().regex(/^\d{1,3}(\.\d{1,6})?$/),
  items: z.array(z.object({
    menuItemId: z.string().min(1).max(191),
    quantity: z.number().int().min(1).max(99),
    unitPrice: money,
  }).strict()).min(1).max(100),
}).strict().refine(input => new Set(input.items.map(item => item.menuItemId)).size === input.items.length, 'Choose each dish only once');

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const receipt = (order: { id: string; orderNumber: string; subtotal: Prisma.Decimal; tax: Prisma.Decimal; total: Prisma.Decimal; recognizedAt: Date | null }) => ({
  id: order.id, orderNumber: order.orderNumber, subtotal: order.subtotal.toFixed(2),
  tax: order.tax.toFixed(2), total: order.total.toFixed(2), recognizedAt: order.recognizedAt?.toISOString() ?? null,
});

export const completeOutletSale: RequestHandler = async (req, res, next) => {
  try {
    const actor = req.auth!;
    // requireRole intentionally lets administrators through. This action is
    // different: only the assigned outlet employee can confirm a sale.
    if (actor.role !== 'OUTLET') throw new ApiError(403, 'Only outlet employees can record outlet sales', 'FORBIDDEN_ROLE');
    const { shopId, taskId } = routeParams(req);
    const input = inputSchema.parse(req.body);
    const supplied = req.headers['idempotency-key'];
    if (typeof supplied !== 'string' || supplied.length < 8 || supplied.length > 200) {
      throw new ApiError(400, 'An idempotency key is required', 'IDEMPOTENCY_REQUIRED');
    }
    const key = hash([scope, shopId, actor.userId, supplied]);
    const fingerprint = hash([taskId, new Prisma.Decimal(input.taxRate).toString(), [...input.items]
      .sort((a, b) => a.menuItemId.localeCompare(b.menuItemId))
      .map(item => [item.menuItemId, item.quantity, new Prisma.Decimal(item.unitPrice).toFixed(2)])]);

    const result = await prisma.$transaction(async tx => {
      // Serialize sale retries and new sales for this shop. This follows the
      // existing order workflow's shop-first lock order.
      await tx.$queryRaw`SELECT id FROM Shop WHERE id = ${shopId} FOR UPDATE`;
      const shop = await tx.shop.findFirst({ where: { id: shopId, active: true, archivedAt: null }, include: { settings: true } });
      const membership = await tx.employeeShopAssignment.findFirst({ where: { shopId, userId: actor.userId } });
      if (!shop || !membership) throw new ApiError(403, 'You cannot access this shop', 'SHOP_FORBIDDEN');

      // A committed sale must remain recoverable even after its shift ends.
      const previous = await tx.idempotencyKey.findUnique({ where: { key } });
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw new ApiError(409, 'This sale key belongs to a different request', 'IDEMPOTENCY_CONFLICT');
        if (previous.resultJson) return { data: previous.resultJson, replayed: true };
        throw new ApiError(409, 'Sale result is unavailable; contact your manager', 'SALE_RESULT_UNAVAILABLE');
      }
      // The payment's unique key is a durable second guard if the ordinary
      // idempotency record is ever removed.
      const paymentKey = hash([scope, key]);
      const priorPayment = await tx.payment.findUnique({ where: { idempotencyKey: paymentKey }, include: { order: true } });
      if (priorPayment) {
        if (priorPayment.requestHash !== fingerprint) throw new ApiError(409, 'This sale key belongs to a different request', 'IDEMPOTENCY_CONFLICT');
        return { data: receipt(priorPayment.order), replayed: true };
      }

      // Lock the selected assignment and its actual member, not any active
      // shift. This prevents submitting against an overdue or different task.
      await tx.$queryRaw`SELECT id FROM TaskAssignment WHERE id = ${taskId} AND shopId = ${shopId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM TaskAssignmentMember WHERE assignmentId = ${taskId} AND userId = ${actor.userId} FOR UPDATE`;
      const now = new Date();
      const assignment = await tx.taskAssignment.findFirst({
        where: {
          id: taskId, shopId, operationalType: 'SERVICE_SHIFT',
          status: { in: ['SCHEDULED', 'AVAILABLE', 'IN_PROGRESS'] },
          scheduledStart: { lte: now }, scheduledEnd: { gt: now },
          members: { some: { userId: actor.userId, status: { in: ['SCHEDULED', 'AVAILABLE', 'IN_PROGRESS'] } } },
        },
      });
      if (!assignment) throw new ApiError(403, 'Choose your active service shift', 'OUTLET_SHIFT_REQUIRED');

      const menu = await tx.menuItem.findMany({
        where: { id: { in: input.items.map(item => item.menuItemId) }, active: true, soldOut: false, category: { shopId, active: true } },
      });
      if (menu.length !== input.items.length) throw new ApiError(409, 'A selected dish is no longer available. Refresh the menu.', 'MENU_ITEM_UNAVAILABLE');
      const byId = new Map(menu.map(item => [item.id, item]));
      const taxRateSnapshot = shop.settings?.taxPercent ?? zero;
      if (!taxRateSnapshot.eq(input.taxRate)) throw new ApiError(409, 'Tax changed. Refresh the menu before recording this sale.', 'OUTLET_PRICE_CHANGED');
      const items = input.items.map(line => {
        const dish = byId.get(line.menuItemId)!;
        if (!dish.price.eq(line.unitPrice)) throw new ApiError(409, 'A dish price changed. Review the updated menu.', 'OUTLET_PRICE_CHANGED');
        return { menuItemId: dish.id, nameSnapshot: dish.name, quantity: line.quantity, unitPrice: dish.price, lineTotal: dish.price.times(line.quantity), preparationStatus: 'READY' as const };
      });
      const subtotal = items.reduce((sum, item) => sum.plus(item.lineTotal), zero);
      const tax = subtotal.times(taxRateSnapshot).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      const total = subtotal.plus(tax);
      if (total.lt(0) || total.gte('10000000000')) throw new ApiError(400, 'Sale total exceeds the supported amount', 'ORDER_TOTAL_LIMIT');

      const order = await tx.order.create({
        data: {
          shopId, createdById: actor.userId, orderNumber: `ORD-${randomUUID().toUpperCase()}`,
          type: 'TAKEAWAY', status: 'COMPLETED', subtotal, tax, taxRateSnapshot, total, confirmedTotal: total,
          items: { create: items }, statusHistory: { create: { status: 'COMPLETED', changedById: actor.userId } },
        },
        include: { items: true },
      });
      const invoice = await tx.invoice.create({ data: {
        shopId, orderId: order.id, invoiceNumber: `INV-${order.orderNumber}`,
        subtotal, tax, discount: zero, total,
      } });
      // The slide confirms a manual sale; it does not verify a payment gateway
      // or assert cash/UPI tender. OTHER keeps it out of the cashier's cash tally.
      const payment = await tx.payment.create({ data: {
        shopId, orderId: order.id, invoiceId: invoice.id, amount: total,
        status: 'SUCCEEDED', methodCode: 'OTHER', verification: 'MANUAL',
        confirmedById: actor.userId, idempotencyKey: paymentKey, requestHash: fingerprint,
      } });
      await journal(tx, { shopId, date: now, kind: 'COLLECTION', sourceId: payment.id, actorId: actor.userId }, [
        { account: accounts.cash, debit: total }, { account: accounts.deposits, credit: total },
      ]);
      await recognizeSale(tx, order, actor.userId, now);
      await tx.auditLog.create({ data: {
        shopId, actorId: actor.userId, module: 'ORDERS', action: 'OUTLET_SALE_COMPLETED',
        resourceType: 'order', resourceId: order.id, requestId: String(req.headers['x-request-id']),
        afterJson: { taskId, orderNumber: order.orderNumber, total: total.toFixed(2), invoiceId: invoice.id, paymentId: payment.id, tenderRecorded: false },
      } });
      await tx.outboxEvent.createMany({ data: [
        { type: 'order.updated', payload: { shopId, orderId: order.id, status: 'COMPLETED' } },
        { type: 'payment.completed', payload: { shopId, orderId: order.id, invoiceId: invoice.id, paymentId: payment.id } },
      ] });
      // Recording a sale starts work on the shift but never completes it.
      await tx.taskAssignmentMember.updateMany({ where: { assignmentId: taskId, userId: actor.userId }, data: { status: 'IN_PROGRESS' } });
      await tx.taskAssignment.update({ where: { id: taskId }, data: { status: 'IN_PROGRESS', actualStart: assignment.actualStart ?? now } });
      if (!assignment.actualStart) await tx.outboxEvent.create({ data: { type: 'task.updated', payload: { shopId, taskId } } });
      await tx.outboxEvent.create({ data: { type: 'inventory.updated', payload: { shopId, orderId: order.id } } });
      const data = receipt({ ...order, recognizedAt: now });
      await tx.idempotencyKey.create({ data: {
        key, scope, shopId, actorId: actor.userId, fingerprint, resultJson: data,
        expiresAt: new Date(now.getTime() + 86_400_000),
      } });
      return { data, replayed: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    ok(res, result.data, result.replayed ? 200 : 201);
  } catch (error) { next(error); }
};
