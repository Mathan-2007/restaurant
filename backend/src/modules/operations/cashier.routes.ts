import { routeParams } from '../../utils/routeParams.js';
import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { requireRole, requireShop } from '../../middleware/auth.js';
import { ApiError, ok } from '../../utils/api.js';
import { collectedStatuses, lockCashier, money, positiveMoney, requestKey, tenderMethod } from '../../utils/finance.js';
import { lockOrder } from '../orders/orderWorkflow.js';

import { postRefund } from '../accounting/sales.js';

import { paymentTotals } from '../payments/paymentTotals.js';

export const cashierRouter = Router();
const cashierAccess = requireRole('CASHIER', 'MANAGER');
const reasonSchema = z.string().trim().min(3).max(500);

cashierRouter.post('/:shopId/cashier-sessions/open', cashierAccess, requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const { shopId } = params;
    const actorId = req.auth!.userId;
    const { openingBalance } = z.object({ openingBalance: money }).parse(req.body);
    const session = await prisma.$transaction(async (tx) => {
      await lockCashier(tx, actorId);
      const open = await tx.cashierSession.findFirst({ where: { shopId, cashierId: actorId, status: 'OPEN' } });
      if (open) throw new ApiError(409, 'A cashier session is already open', 'CASHIER_SESSION_OPEN');
      const value = await tx.cashierSession.create({ data: { shopId, cashierId: actorId, openingBalance } });
      await tx.auditLog.create({ data: { shopId, actorId, module: 'PAYMENTS', action: 'CASHIER_SESSION_OPENED', resourceType: 'cashier_session', resourceId: value.id, requestId: String(req.headers['x-request-id']), afterJson: { openingBalance } } });
      return value;
    });
    ok(res, session, 201);
  } catch (error) { next(error); }
});

cashierRouter.post('/:shopId/cashier-sessions/close', cashierAccess, requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const { shopId } = params;
    const actorId = req.auth!.userId;
    const input = z.object({ actualClosingBalance: money, closingNotes: z.string().max(500).optional() }).parse(req.body);
    const closed = await prisma.$transaction(async (tx) => {
      await lockCashier(tx, actorId);
      const open = await tx.cashierSession.findFirst({ where: { shopId, cashierId: actorId, status: 'OPEN' } });
      if (!open) throw new ApiError(404, 'No open cashier session', 'CASHIER_SESSION_NOT_FOUND');
      const closedAt = new Date();
      const period = { gte: open.openedAt, lte: closedAt };
      const where = { shopId, confirmedById: actorId, status: { in: [...collectedStatuses] }, createdAt: period };
      const [cash, split, refunds] = await Promise.all([
        tx.payment.aggregate({ where: { ...where, methodCode: 'CASH' }, _sum: { amount: true } }),
        tx.payment.findMany({ where: { ...where, methodCode: 'SPLIT' }, select: { id: true } }),
        tx.refund.aggregate({ where: { shopId, approvedById: actorId, payoutMethod: 'CASH', status: 'APPROVED', reviewedAt: period }, _sum: { amount: true } }),
      ]);
      const splitCash = await tx.splitPayment.aggregate({ where: { paymentId: { in: split.map(({ id }) => id) }, methodCode: 'CASH' }, _sum: { amount: true } });
      const expected = open.openingBalance.plus(cash._sum.amount ?? 0).plus(splitCash._sum.amount ?? 0).minus(refunds._sum.amount ?? 0);
      const actual = new Prisma.Decimal(input.actualClosingBalance);
      const difference = actual.minus(expected);
      const value = await tx.cashierSession.update({
        where: { id: open.id },
        data: { status: 'CLOSED', actualClosingBalance: actual, expectedClosingBalance: expected, difference, closingNotes: input.closingNotes, closedAt },
      });
      await tx.auditLog.create({ data: { shopId, actorId, module: 'PAYMENTS', action: 'CASHIER_SESSION_CLOSED', resourceType: 'cashier_session', resourceId: value.id, requestId: String(req.headers['x-request-id']), afterJson: { expected: expected.toFixed(2), actual: actual.toFixed(2), difference: difference.toFixed(2) } } });
      return value;
    });
    ok(res, closed);
  } catch (error) { next(error); }
});

cashierRouter.get('/:shopId/cashier-sessions', cashierAccess, requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const where = { shopId: params.shopId, ...(req.auth!.role === 'CASHIER' ? { cashierId: req.auth!.userId } : {}) };
    ok(res, await prisma.cashierSession.findMany({ where, orderBy: { openedAt: 'desc' }, take: 100 }));
  } catch (error) { next(error); }
});

cashierRouter.post('/:shopId/payments/:paymentId/split', cashierAccess, requireShop, (_req, _res, next) => {
  next(new ApiError(409, 'Record split tenders when confirming payment. Confirmed payments cannot be reclassified.', 'PAYMENT_ALREADY_RECORDED'));
});

cashierRouter.get('/:shopId/refunds', cashierAccess, requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const { shopId } = params;
    const refunds = await prisma.refund.findMany({ where: { shopId }, orderBy: { createdAt: 'desc' }, take: 100 });
    const payments = await prisma.payment.findMany({
      where: { shopId, OR: [{ status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED'] } }, { id: { in: refunds.map(({ paymentId }) => paymentId) } }] },
      select: { id: true, orderId: true, amount: true, methodCode: true, status: true, order: { select: { orderNumber: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const splits = await prisma.splitPayment.findMany({ where: { paymentId: { in: payments.filter(({ methodCode }) => methodCode === 'SPLIT').map(({ id }) => id) } }, select: { paymentId: true, methodCode: true, amount: true } });
    ok(res, { refunds, payments: payments.map((payment) => ({ ...payment, splitPayments: splits.filter(({ paymentId }) => paymentId === payment.id) })) });
  } catch (error) { next(error); }
});

cashierRouter.post('/:shopId/refunds/:paymentId/request', cashierAccess, requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const { shopId, paymentId } = params;
    const input = z.object({ amount: positiveMoney, reason: reasonSchema }).parse(req.body);
    const key = requestKey(req.headers['idempotency-key']);
    const actorId = req.auth!.userId;
    const original = await prisma.payment.findFirst({ where: { id: paymentId, shopId }, select: { orderId: true } });
    if (!original) throw new ApiError(404, 'Payment not found', 'PAYMENT_NOT_FOUND');
    const result = await prisma.$transaction(async (tx) => {
      await lockOrder(tx, shopId, original.orderId);
      const idempotencyKey = `${actorId}:${key}`;
      const existing = await tx.refund.findUnique({ where: { idempotencyKey } });
      if (existing) {
        if (existing.shopId !== shopId || existing.paymentId !== paymentId || !existing.amount.eq(input.amount) || existing.reason !== input.reason) {
          throw new ApiError(409, 'Idempotency key has already been used', 'IDEMPOTENCY_CONFLICT');
        }
        return { value: existing, created: false };
      }
      const payment = await tx.payment.findFirst({ where: { id: paymentId, shopId, status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED'] } } });
      if (!payment) throw new ApiError(409, 'Payment cannot be refunded', 'PAYMENT_NOT_REFUNDABLE');
      const reserved = await tx.refund.aggregate({ where: { paymentId, shopId, status: { in: ['PENDING', 'APPROVED'] } }, _sum: { amount: true } });
      if (payment.amount.minus(reserved._sum.amount ?? 0).lt(input.amount)) throw new ApiError(409, 'Refund exceeds the remaining refundable amount', 'REFUND_TOO_LARGE');
      const value = await tx.refund.create({ data: { shopId, paymentId, ...input, idempotencyKey } });
      await tx.auditLog.create({ data: { shopId, actorId, module: 'PAYMENTS', action: 'REFUND_REQUESTED', resourceType: 'refund', resourceId: value.id, requestId: String(req.headers['x-request-id']), afterJson: { amount: input.amount }, reason: input.reason } });
      return { value, created: true };
    });
    ok(res, result.value, result.created ? 201 : 200);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return next(new ApiError(409, 'Idempotency key has already been used', 'IDEMPOTENCY_CONFLICT'));
    }
    next(error);
  }
});

const refundDecision = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('REJECTED'), reason: reasonSchema }),
  z.object({ decision: z.literal('APPROVED'), reason: reasonSchema, payoutMethod: tenderMethod, payoutReference: z.string().trim().min(1).max(191).optional() }),
]);

cashierRouter.post('/:shopId/refunds/:refundId/approve', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const { shopId, refundId } = params;
    const actorId = req.auth!.userId;
    const input = refundDecision.parse(req.body);
    const original = await prisma.refund.findFirst({ where: { id: refundId, shopId }, select: { paymentId: true } });
    if (!original) throw new ApiError(404, 'Refund not found', 'REFUND_NOT_FOUND');
    const paymentRecord = await prisma.payment.findFirst({ where: { id: original.paymentId, shopId }, select: { orderId: true } });
    if (!paymentRecord) throw new ApiError(409, 'Original payment is unavailable', 'PAYMENT_NOT_REFUNDABLE');
    const updated = await prisma.$transaction(async (tx) => {
      await lockCashier(tx, actorId);
      await lockOrder(tx, shopId, paymentRecord.orderId);
      const refund = await tx.refund.findFirst({ where: { id: refundId, shopId } });
      if (!refund || refund.status !== 'PENDING') throw new ApiError(409, 'Refund has already been reviewed', 'REFUND_ALREADY_REVIEWED');
      const reviewedAt = new Date();
      if (input.decision === 'APPROVED') {
        const payment = await tx.payment.findFirst({ where: { id: refund.paymentId, shopId, status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED'] } } });
        if (!payment) throw new ApiError(409, 'Payment cannot be refunded', 'PAYMENT_NOT_REFUNDABLE');
        if (['UPI', 'CARD'].includes(input.payoutMethod) && !input.payoutReference) throw new ApiError(400, 'Enter the manual payout reference', 'REFUND_REFERENCE_REQUIRED');
        const approved = await tx.refund.findMany({ where: { paymentId: payment.id, shopId, status: 'APPROVED' }, select: { amount: true, payoutMethod: true } });
        const refunded = approved.reduce((total, row) => total.plus(row.amount), new Prisma.Decimal(0)).plus(refund.amount);
        if (refunded.gt(payment.amount)) throw new ApiError(409, 'Refund exceeds the remaining refundable amount', 'REFUND_TOO_LARGE');

        if (payment.methodCode === 'SPLIT') {
          const parts = await tx.splitPayment.aggregate({ where: { paymentId: payment.id, methodCode: input.payoutMethod }, _sum: { amount: true } });
          const tenderRefunded = approved.filter((row) => !row.payoutMethod || row.payoutMethod === input.payoutMethod)
            .reduce((total, row) => total.plus(row.amount), new Prisma.Decimal(0)).plus(refund.amount);
          if (tenderRefunded.gt(parts._sum.amount ?? 0)) throw new ApiError(409, 'Refund exceeds the original tender amount', 'REFUND_TENDER_LIMIT');
        } else if (payment.methodCode !== input.payoutMethod) {
          throw new ApiError(400, 'Refund payout must use the original payment method', 'REFUND_TENDER_MISMATCH');
        }

        await postRefund(tx, {
          id: refund.id, orderId: payment.orderId, paymentId: payment.id, shopId, amount: refund.amount,
          date: reviewedAt, actorId,
        });
        await tx.payment.update({ where: { id: payment.id }, data: { status: refunded.eq(payment.amount) ? 'REFUNDED' : 'PARTIALLY_REFUNDED' } });
      }
      const value = await tx.refund.update({
        where: { id: refund.id },
        data: {
          status: input.decision, approvedById: actorId, reviewedAt,
          ...(input.decision === 'APPROVED' ? { payoutMethod: input.payoutMethod, payoutReference: input.payoutReference } : {}),
        },
      });
      if (input.decision === 'APPROVED') {
        const order = await tx.order.findFirstOrThrow({ where: { id: paymentRecord.orderId, shopId } });
        if (!order.recognizedAt && !['PAID', 'COMPLETED'].includes(order.status)) {
          const totals = await paymentTotals(tx, order);
          await tx.order.update({ where: { id: order.id }, data: { confirmedTotal: totals.collected } });
        }
      }
      await tx.auditLog.create({ data: { shopId, actorId, module: 'PAYMENTS', action: input.decision === 'APPROVED' ? 'REFUND_PAYOUT_RECORDED_MANUALLY' : 'REFUND_REJECTED', resourceType: 'refund', resourceId: value.id, requestId: String(req.headers['x-request-id']), beforeJson: { status: refund.status }, afterJson: { status: value.status, amount: value.amount.toString(), payoutMethod: value.payoutMethod }, reason: input.reason } });
      await tx.outboxEvent.create({ data: { type: 'payment.refund.updated', payload: { shopId, orderId: paymentRecord.orderId, refundId: value.id, status: value.status } } });
      return value;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});
