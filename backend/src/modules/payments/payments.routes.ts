import { routeParams } from '../../utils/routeParams.js';
import { Router } from 'express';
import QRCode from 'qrcode';
import { Prisma, type Order, type Payment } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { requireAuth, requireRole, requireShop } from '../../middleware/auth.js';
import { ApiError, ok } from '../../utils/api.js';
import { collectedStatuses, fingerprint, lockCashier, money, positiveMoney, requestKey, tenderMethod } from '../../utils/finance.js';
import { createKitchenTicket, finishTableSession, lockOrder } from '../orders/orderWorkflow.js';

import { recognizeSale } from '../accounting/sales.js';
import { printableBalance, paymentTotals } from './paymentTotals.js';
import { upiPayload } from './upi.js';
import { accounts, journal, zero } from '../accounting/journal.js';

export const paymentsRouter = Router();
paymentsRouter.use(requireAuth);

const cashierAccess = requireRole('CASHIER');
const reference = z.string().trim().min(1).max(191);
const paymentSchema = z.object({
  methodCode: z.enum(['CASH', 'UPI', 'CARD', 'OTHER', 'SPLIT']),
  amount: positiveMoney.optional(),
  manualConfirmed: z.literal(true).optional(),
  receivedAmount: money.optional(),
  reference: reference.optional(),
  splitPayments: z.array(z.object({ methodCode: tenderMethod, amount: positiveMoney, reference: reference.optional() })).min(2).max(10).optional(),
}).strict().superRefine((value, ctx) => {
  const issue = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [field], message });
  if (value.methodCode === 'CASH' && value.receivedAmount === undefined) issue('receivedAmount', 'Enter the cash received');
  if (value.methodCode !== 'CASH' && value.receivedAmount !== undefined) issue('receivedAmount', 'Cash received is only used for cash payments');
  if (value.methodCode === 'SPLIT' && !value.splitPayments) issue('splitPayments', 'Enter the split payment amounts');
  if (value.methodCode !== 'SPLIT' && value.splitPayments) issue('splitPayments', 'Select split payment for multiple tenders');
});

function paymentReceipt(payment: Payment) {
  return {
    id: payment.id, orderId: payment.orderId, shopId: payment.shopId, amount: payment.amount,
    status: payment.status, methodCode: payment.methodCode, verification: payment.verification, createdAt: payment.createdAt,
    invoiceId: payment.invoiceId, confirmedById: payment.confirmedById, reference: payment.reference,
  };
}

function canInvoice(order: Pick<Order, 'status' | 'type'>) {
  if (order.status === 'AWAITING_PAYMENT') return true;
  return order.type === 'TAKEAWAY' && ['SUBMITTED', 'ACCEPTED', 'PREPARING', 'PARTIALLY_READY', 'READY'].includes(order.status);
}

async function getInvoice(tx: Prisma.TransactionClient, order: Order) {
  return await tx.invoice.findFirst({ where: { orderId: order.id, shopId: order.shopId }, orderBy: { createdAt: 'asc' } })
    ?? tx.invoice.create({ data: {
      shopId: order.shopId,
      orderId: order.id,
      invoiceNumber: `INV-${order.orderNumber}`,
      subtotal: order.subtotal,
      tax: order.tax,
      discount: '0.00',
      total: order.total,
    } });
}

paymentsRouter.post('/:shopId/:orderId/request', requireRole('WAITER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const { shopId, orderId } = params;
    const updated = await prisma.$transaction(async (tx) => {
      await lockOrder(tx, shopId, orderId);
      const order = await tx.order.findFirst({ where: { id: orderId, shopId } });
      if (!order) throw new ApiError(404, 'Order not found', 'ORDER_NOT_FOUND');
      if (order.type !== 'DINE_IN' || !['SERVED', 'AWAITING_PAYMENT'].includes(order.status)) {
        throw new ApiError(409, 'Billing can be requested after the dine-in order is served', 'ORDER_NOT_BILLABLE');
      }
      if (order.status === 'AWAITING_PAYMENT') return order;
      const value = await tx.order.update({ where: { id: order.id }, data: { status: 'AWAITING_PAYMENT' } });
      await tx.orderStatusHistory.create({ data: { orderId, status: 'AWAITING_PAYMENT', changedById: req.auth!.userId } });
      if (order.tableSessionId) {
        await tx.restaurantTable.updateMany({
          where: { shopId, sessions: { some: { id: order.tableSessionId, active: true } } },
          data: { status: 'AWAITING_PAYMENT' },
        });
      }
      await tx.outboxEvent.create({ data: { type: 'payment.requested', payload: { shopId, orderId } } });
      await tx.notification.create({ data: { shopId, type: 'PAYMENT_REQUESTED', title: 'Payment requested', body: `Order ${order.orderNumber} is awaiting payment` } });
      await tx.auditLog.create({ data: { shopId, actorId: req.auth!.userId, module: 'PAYMENTS', action: 'PAYMENT_REQUESTED', resourceType: 'order', resourceId: orderId, requestId: String(req.headers['x-request-id']) } });
      return value;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

paymentsRouter.post('/:shopId/:orderId/invoice', cashierAccess, requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const { shopId, orderId } = params;
    const invoice = await prisma.$transaction(async (tx) => {
      await lockOrder(tx, shopId, orderId);
      const order = await tx.order.findFirst({ where: { id: orderId, shopId } });
      if (!order) throw new ApiError(404, 'Order not found', 'ORDER_NOT_FOUND');
      const existing = await tx.invoice.findFirst({ where: { shopId, orderId }, orderBy: { createdAt: 'asc' } });
      if (existing) return existing;
      if (!canInvoice(order)) throw new ApiError(409, 'Order is not ready for invoicing', 'ORDER_NOT_BILLABLE');
      const created = await getInvoice(tx, order);
      await tx.auditLog.create({ data: { shopId, actorId: req.auth!.userId, module: 'PAYMENTS', action: 'INVOICE_CREATED', resourceType: 'invoice', resourceId: created.id, requestId: String(req.headers['x-request-id']) } });
      return created;
    });
    ok(res, invoice);
  } catch (error) { next(error); }
});

paymentsRouter.get('/:shopId/:orderId/checkout', cashierAccess, requireShop, async (req, res, next) => {
  try {
    const { shopId, orderId } = routeParams(req);
    const data = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({ where: { shopId, id: orderId } });
      if (!order) throw new ApiError(404, 'Order not found', 'ORDER_NOT_FOUND');
      const [invoice, amounts, history, setting] = await Promise.all([
        tx.invoice.findFirst({ where: { shopId, orderId }, orderBy: { createdAt: 'asc' } }),
        paymentTotals(tx, order),
        tx.payment.findMany({ where: { shopId, orderId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
        tx.shopSettings.findUnique({ where: { shopId }, select: { currency: true, upiId: true, upiMerchantName: true } }),
      ]);
      const [parts, cashiers] = await Promise.all([
        tx.splitPayment.findMany({ where: { paymentId: { in: history.map(({ id }) => id) } }, select: { paymentId: true, methodCode: true, amount: true, reference: true } }),
        tx.user.findMany({ where: { id: { in: history.flatMap(({ confirmedById }) => confirmedById ? [confirmedById] : []) } }, select: { id: true, fullName: true } }),
      ]);
      return {
        invoice, ...printableBalance(amounts),
        payments: history.map((payment) => ({
          ...paymentReceipt(payment), splitPayments: parts.filter(({ paymentId }) => paymentId === payment.id),
          confirmedBy: cashiers.find(({ id }) => id === payment.confirmedById)?.fullName ?? null,
        })),
        upi: setting?.currency === 'INR' && setting.upiId && setting.upiMerchantName ? { id: setting.upiId, merchantName: setting.upiMerchantName } : null,
      };
    });
    res.setHeader('Cache-Control', 'private, no-store');
    ok(res, data);
  } catch (error) { next(error); }
});

paymentsRouter.get('/:shopId/:orderId/upi-qr.svg', cashierAccess, requireShop, async (req, res, next) => {
  try {
    const { shopId, orderId } = routeParams(req);
    const query = z.object({ amount: positiveMoney.optional() }).parse(req.query);
    const { payload } = await prisma.$transaction(async (tx) => {
      const [order, invoice, settings] = await Promise.all([
        tx.order.findFirst({ where: { shopId, id: orderId } }),
        tx.invoice.findFirst({ where: { shopId, orderId }, orderBy: { createdAt: 'asc' } }),
        tx.shopSettings.findUnique({ where: { shopId }, select: { upiId: true, upiMerchantName: true, currency: true } }),
      ]);
      if (!order || !invoice || !canInvoice(order)) throw new ApiError(404, 'Generate an open invoice before displaying its QR', 'INVOICE_NOT_PAYABLE');
      if (settings?.currency !== 'INR' || !settings.upiId || !settings.upiMerchantName) throw new ApiError(409, 'This branch has no INR UPI configuration', 'UPI_NOT_CONFIGURED');
      const totals = await paymentTotals(tx, order);
      const amount = query.amount ? new Prisma.Decimal(query.amount) : totals.outstanding;
      if (amount.lte(0) || amount.gt(totals.outstanding)) throw new ApiError(400, 'Enter an amount within the outstanding balance', 'PAYMENT_AMOUNT_INVALID');
      return { payload: upiPayload({ id: settings.upiId, merchantName: settings.upiMerchantName }, amount.toFixed(2), invoice.invoiceNumber) };
    });
    const svg = await QRCode.toString(payload, { type: 'svg', errorCorrectionLevel: 'M', margin: 4 });
    res.type('image/svg+xml').set('Cache-Control', 'private, no-store').send(svg);
  } catch (error) { next(error); }
});

function referenceRows(shopId: string, input: z.infer<typeof paymentSchema>) {
  const tenders = input.splitPayments ?? [input];
  return tenders.flatMap(({ methodCode, reference }) => {
    if (!reference || !['UPI', 'CARD'].includes(methodCode)) return [];
    const normalized = reference.trim().toUpperCase().replace(/[\s-]+/g, '');
    if (!/^[A-Z0-9:/_.]+$/.test(normalized)) throw new ApiError(400, 'Use a valid transaction reference', 'REFERENCE_INVALID');
    return [{ normalized, scope: methodCode === 'UPI' ? 'UPI' : `CARD:${shopId}` }];
  });
}

paymentsRouter.post('/:shopId/:orderId/pay', cashierAccess, requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const { shopId, orderId } = params;
    const actorId = req.auth!.userId;
    const input = paymentSchema.parse(req.body);
    const key = requestKey(req.headers['idempotency-key']);
    const requestHash = fingerprint(input);

    const result = await prisma.$transaction(async (tx) => {
      await lockCashier(tx, actorId);
      await lockOrder(tx, shopId, orderId);
      const order = await tx.order.findFirst({ where: { id: orderId, shopId }, include: { items: true } });
      if (!order) throw new ApiError(404, 'Order not found', 'ORDER_NOT_FOUND');
      const existing = await tx.payment.findUnique({ where: { idempotencyKey: key } });
      if (existing) {
        if (existing.shopId !== shopId || existing.orderId !== orderId || existing.confirmedById !== actorId
            || (existing.requestHash ? existing.requestHash !== requestHash : existing.methodCode !== input.methodCode)) {
          throw new ApiError(409, 'Idempotency key has already been used', 'IDEMPOTENCY_CONFLICT');
        }
        const invoice = await tx.invoice.findFirst({ where: { shopId, orderId }, orderBy: { createdAt: 'asc' } });
        const totals = await paymentTotals(tx, order);
        return { invoice, payment: paymentReceipt(existing), ...printableBalance(totals), change: existing.changeAmount?.toFixed(2) ?? null };
      }
      await requireActiveCashierShift(tx, shopId, actorId, new Date());
      const before = await paymentTotals(tx, order);
      const canFreeSettle = order.total.isZero() && !await tx.payment.count({ where: { shopId, orderId, status: { in: [...collectedStatuses] } } });
      if ((!before.outstanding.gt(0) && !canFreeSettle) || ['PAID', 'COMPLETED'].includes(order.status)) {
        throw new ApiError(409, 'The invoice is already settled', 'PAYMENT_DUPLICATE');
      }
      if (!canInvoice(order)) throw new ApiError(409, 'Order is not ready for payment', 'ORDER_NOT_BILLABLE');

      const invoice = await getInvoice(tx, order);
      if (!invoice.total.eq(order.total)) throw new ApiError(409, 'Invoice does not match this order', 'INVOICE_TOTAL_MISMATCH');
      const amount = input.amount ? new Prisma.Decimal(input.amount) : before.outstanding;
      if (amount.gt(before.outstanding) || (amount.lte(0) && !canFreeSettle)) {
        throw new ApiError(400, 'Enter an amount within the outstanding balance', 'PAYMENT_AMOUNT_INVALID');
      }
      const change = input.receivedAmount ? new Prisma.Decimal(input.receivedAmount).minus(amount) : null;
      if (change?.isNegative()) throw new ApiError(400, 'Cash received is less than the selected payment', 'CASH_INSUFFICIENT');
      if (input.splitPayments) {
        const total = input.splitPayments.reduce((sum, part) => sum.plus(part.amount), zero);
        if (!total.eq(amount)) throw new ApiError(400, 'Split amounts must equal the selected payment amount', 'INVALID_SPLIT_TOTAL');
      }
      const refs = referenceRows(shopId, input);
      if (new Set(refs.map(({ scope, normalized }) => `${scope}:${normalized}`)).size !== refs.length) {
        throw new ApiError(409, 'A transaction reference appears twice in this payment', 'DUPLICATE_TRANSACTION_REFERENCE');
      }
      if (refs.length && await tx.paymentReference.count({ where: { OR: refs } })) {
        throw new ApiError(409, 'This transaction reference is already recorded', 'DUPLICATE_TRANSACTION_REFERENCE');
      }
      const payment = await tx.payment.create({ data: {
        shopId, orderId, invoiceId: invoice.id, amount, status: 'SUCCEEDED', methodCode: input.methodCode,
        reference: input.reference, idempotencyKey: key, confirmedById: actorId,
        verification: 'MANUAL', requestHash, changeAmount: change,
      } });
      if (refs.length) {
        try {
          await tx.paymentReference.createMany({ data: refs.map((ref) => ({ ...ref, paymentId: payment.id })) });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            throw new ApiError(409, 'This transaction reference is already recorded', 'DUPLICATE_TRANSACTION_REFERENCE');
          }
          throw error;
        }
      }
      if (input.splitPayments) {
        await tx.splitPayment.createMany({ data: input.splitPayments.map((part) => ({ ...part, paymentId: payment.id })) });
      }
      await journal(tx, { shopId, date: payment.createdAt, kind: 'COLLECTION', sourceId: payment.id, actorId }, [
        { account: accounts.cash, debit: payment.amount }, { account: accounts.deposits, credit: payment.amount },
      ]);
      const totals = { collected: before.collected.plus(amount), outstanding: before.outstanding.minus(amount) };
      const fullyPaid = totals.outstanding.isZero();
      const status = fullyPaid
        ? order.type === 'DINE_IN' ? 'COMPLETED' : order.status === 'AWAITING_PAYMENT' ? 'SUBMITTED' : order.status
        : order.status;
      await tx.order.update({ where: { id: order.id }, data: { status, confirmedTotal: totals.collected } });
      if (status !== order.status) {
        await tx.orderStatusHistory.create({ data: { orderId, status, changedById: actorId } });
      }
      if (fullyPaid && order.type === 'TAKEAWAY' && order.status === 'AWAITING_PAYMENT') await createKitchenTicket(tx, order);
      if (fullyPaid && order.type === 'DINE_IN') {
        await recognizeSale(tx, order, actorId, payment.createdAt);
        await finishTableSession(tx, order.tableSessionId, shopId);
      }
      await tx.outboxEvent.create({ data: { type: fullyPaid ? 'payment.completed' : 'payment.partial', payload: { shopId, orderId, invoiceId: invoice.id, paymentId: payment.id } } });
      await tx.auditLog.create({ data: {
        shopId, actorId, module: 'PAYMENTS', action: 'PAYMENT_CONFIRMED_MANUALLY', resourceType: 'payment', resourceId: payment.id,
        requestId: String(req.headers['x-request-id']), afterJson: { amount: payment.amount.toFixed(2), method: payment.methodCode, invoiceId: invoice.id, ...printableBalance(totals) },
      } });
      return { invoice, payment: paymentReceipt(payment), ...printableBalance(totals), change: change?.toFixed(2) ?? null };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    ok(res, result);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return next(new ApiError(409, 'Payment or invoice was recorded concurrently', 'PAYMENT_CONFLICT'));
    }
    next(error);
  }
});

paymentsRouter.get('/:shopId/invoices', requireRole('CASHIER', 'MANAGER', 'WAITER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const { page, limit } = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(50).default(20) }).parse(req.query);
    const where = { shopId: params.shopId, ...(req.auth!.role === 'WAITER' ? { order: { type: 'DINE_IN' as const } } : {}) };
    const [items, total] = await Promise.all([
      prisma.invoice.findMany({ where, include: { order: true }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
      prisma.invoice.count({ where }),
    ]);
    ok(res, { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { next(error); }
});

async function requireActiveCashierShift(tx: Prisma.TransactionClient, shopId: string, userId: string, now: Date) {
  const assignments = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT a.id FROM TaskAssignment a
    INNER JOIN TaskAssignmentMember m ON m.assignmentId = a.id
    WHERE a.shopId = ${shopId}
      AND a.operationalType IN ('ORDER_TAKING', 'SERVICE_SHIFT')
      AND a.status IN ('SCHEDULED', 'AVAILABLE', 'IN_PROGRESS')
      AND a.scheduledStart <= ${now} AND a.scheduledEnd > ${now}
      AND m.userId = ${userId} AND m.status IN ('SCHEDULED', 'AVAILABLE', 'IN_PROGRESS')
    LIMIT 1 FOR UPDATE`;
  if (!assignments.length) throw new ApiError(403, 'You need an active cashier service shift', 'CASHIER_SHIFT_REQUIRED');
}

paymentsRouter.post('/:shopId/:orderId/complete-bill', cashierAccess, requireShop, async (req, res, next) => {
  try {
    const { shopId, orderId } = routeParams(req);
    const actorId = req.auth!.userId;
    const key = requestKey(req.headers['idempotency-key']);
    const result = await prisma.$transaction(async (tx) => {
      await lockCashier(tx, actorId);
      await lockOrder(tx, shopId, orderId);
      const order = await tx.order.findFirst({ where: { id: orderId, shopId }, include: { items: true } });
      if (!order) throw new ApiError(404, 'Order not found', 'ORDER_NOT_FOUND');
      if (order.type !== 'DINE_IN') throw new ApiError(409, 'Direct completion is available for dine-in orders', 'ORDER_TYPE_NOT_BILLABLE');
      const existing = await tx.payment.findUnique({ where: { idempotencyKey: key } });
      if (existing) {
        if (existing.shopId !== shopId || existing.orderId !== orderId || existing.confirmedById !== actorId || existing.requestHash !== fingerprint({ directBill: true, orderId, shopId })) {
          throw new ApiError(409, 'Idempotency key has already been used', 'IDEMPOTENCY_CONFLICT');
        }
        const invoice = await tx.invoice.findFirst({ where: { shopId, orderId }, orderBy: { createdAt: 'asc' } });
        return { invoice, payment: paymentReceipt(existing), authoritativeAmount: existing.amount.toFixed(2), completed: true };
      }
      await requireActiveCashierShift(tx, shopId, actorId, new Date());
      if (!['SERVED', 'AWAITING_PAYMENT'].includes(order.status)) throw new ApiError(409, 'Order is not eligible for bill completion', 'ORDER_NOT_BILLABLE');
      const totals = await paymentTotals(tx, order);
      const invoice = await getInvoice(tx, order);
      if (!invoice.total.eq(order.total)) throw new ApiError(409, 'Invoice does not match this order', 'INVOICE_TOTAL_MISMATCH');
      if (totals.outstanding.isZero()) {
        const payment = await tx.payment.create({ data: {
          shopId, orderId, invoiceId: invoice.id, amount: totals.outstanding,
          status: 'SUCCEEDED', methodCode: 'MANUAL', idempotencyKey: key,
          confirmedById: actorId, verification: 'MANUAL', requestHash: fingerprint({ directBill: true, orderId, shopId }),
        } });
        await journal(tx, { shopId, date: payment.createdAt, kind: 'COLLECTION', sourceId: payment.id, actorId }, [
          { account: accounts.cash, debit: payment.amount }, { account: accounts.deposits, credit: payment.amount },
        ]);
        await tx.order.update({ where: { id: order.id }, data: { status: 'COMPLETED', confirmedTotal: totals.collected.plus(payment.amount) } });
        await tx.orderStatusHistory.create({ data: { orderId, status: 'COMPLETED', changedById: actorId } });
        await recognizeSale(tx, order, actorId, payment.createdAt);
        await finishTableSession(tx, order.tableSessionId, shopId);
        await tx.outboxEvent.create({ data: { type: 'payment.completed', payload: { shopId, orderId, invoiceId: invoice.id, paymentId: payment.id } } });
        await tx.notification.create({ data: { shopId, type: 'PAYMENT_COMPLETED', title: 'Payment completed', body: `Order ${order.orderNumber} was completed by the cashier` } });
        await tx.auditLog.create({ data: { shopId, actorId, module: 'PAYMENTS', action: 'PAYMENT_CONFIRMED_MANUALLY', resourceType: 'payment', resourceId: payment.id, requestId: String(req.headers['x-request-id']), afterJson: { amount: payment.amount.toFixed(2), method: 'MANUAL', invoiceId: invoice.id } } });
        return { invoice, payment: paymentReceipt(payment), authoritativeAmount: payment.amount.toFixed(2), completed: true };
      }
      throw new ApiError(409, 'The invoice is not settled', 'PAYMENT_DUPLICATE');
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    ok(res, result);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return next(new ApiError(409, 'Bill completion was recorded concurrently', 'PAYMENT_CONFLICT'));
    next(error);
  }
});
