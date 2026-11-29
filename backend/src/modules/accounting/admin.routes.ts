import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { ApiError, ok } from '../../utils/api.js';
import { fingerprint, money, positiveMoney, requestKey, tenderMethod } from '../../utils/finance.js';
import { csvCell } from '../../utils/csv.js';
import { routeParams } from '../../utils/routeParams.js';
import { accounts, journal, zero } from './journal.js';
import { financeQuery, financialSummary, periodFor } from './report.js';

export const adminAccountingRouter = Router();
const reason = z.string().trim().min(5).max(500);

adminAccountingRouter.get('/finance/summary', async (req, res, next) => {
  try {
    const period = periodFor(financeQuery.parse(req.query));
    ok(res, await prisma.$transaction((tx) => financialSummary(tx, period)));
  } catch (error) { next(error); }
});

adminAccountingRouter.get('/finance/journals', async (req, res, next) => {
  try {
    const input = financeQuery.extend({ account: z.string().max(40).optional(), kind: z.string().max(40).optional(), sourceId: z.string().max(191).optional() }).parse(req.query);
    const { start, end, shopIds } = periodFor(input);
    const where = {
      shopId: shopIds.length ? { in: shopIds } : undefined, date: { gte: start, lte: end }, kind: input.kind, sourceId: input.sourceId,
      lines: input.account ? { some: { account: input.account } } : undefined,
    };
    const [items, total] = await Promise.all([
      prisma.accountingJournal.findMany({ where, include: { lines: { orderBy: { account: 'asc' } } }, orderBy: [{ date: 'desc' }, { id: 'desc' }], skip: (input.page - 1) * input.limit, take: input.limit }),
      prisma.accountingJournal.count({ where }),
    ]);
    ok(res, { items, total, page: input.page, limit: input.limit });
  } catch (error) { next(error); }
});

adminAccountingRouter.get('/finance/sale-costs', async (req, res, next) => {
  try {
    const input = financeQuery.extend({ unresolved: z.enum(['true', 'false']).optional(), orderId: z.string().max(191).optional() }).parse(req.query);
    const { start, end, shopIds } = periodFor(input);
    const where = {
      orderId: input.orderId,
      order: { shopId: shopIds.length ? { in: shopIds } : undefined, recognizedAt: { gte: start, lte: end } },
      ...(input.unresolved === 'true' ? { missingReason: { not: null }, correction: { is: null } } : {}),
    } satisfies Prisma.SaleCostSnapshotWhereInput;
    const [items, total] = await Promise.all([
      prisma.saleCostSnapshot.findMany({ where, include: { correction: true, order: { select: { orderNumber: true, shopId: true, recognizedAt: true } } }, orderBy: [{ order: { recognizedAt: 'desc' } }, { id: 'desc' }], skip: (input.page - 1) * input.limit, take: input.limit }),
      prisma.saleCostSnapshot.count({ where }),
    ]);
    ok(res, { items, total, page: input.page, limit: input.limit });
  } catch (error) { next(error); }
});

adminAccountingRouter.post('/finance/sale-costs/:snapshotId/correct', async (req, res, next) => {
  try {
    const { snapshotId } = routeParams(req);
    const input = z.object({ additionalCost: money, reason, evidence: z.string().trim().min(3).max(500) }).strict().parse(req.body);
    const actorId = req.auth!.userId;
    const correction = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM SaleCostSnapshot WHERE id = ${snapshotId} FOR UPDATE`;
      const original = await tx.saleCostSnapshot.findUnique({ where: { id: snapshotId }, include: { order: true, correction: true } });
      if (!original || !original.order.recognizedAt) throw new ApiError(404, 'Sale cost record not found', 'SALE_COST_NOT_FOUND');
      if (!original.missingReason || original.correction) throw new ApiError(409, 'The missing cost was already resolved or was fully recorded', 'SALE_COST_ALREADY_RESOLVED');
      const adjustment = new Prisma.Decimal(input.additionalCost);
      const value = await tx.saleCostCorrection.create({ data: { snapshotId, adjustment, reason: input.reason, evidence: input.evidence, actorId } });
      const { shopId, recognizedAt } = original.order;
      await journal(tx, { shopId, date: recognizedAt, kind: 'SALE_COST_CORRECTION', sourceId: value.id, actorId }, [
        { account: accounts.cost, debit: adjustment }, { account: accounts.historicalCost, credit: adjustment },
      ]);
      await tx.auditLog.create({ data: {
        shopId, actorId, action: 'SALE_COST_CORRECTED', module: 'FINANCE', resourceType: 'sale_cost_snapshot', resourceId: original.id,
        requestId: String(req.headers['x-request-id']), reason: input.reason,
        beforeJson: { missingReason: original.missingReason, knownCost: original.ingredientsCost?.toFixed(2) ?? null },
        afterJson: { addedCost: adjustment.toFixed(2), evidence: input.evidence, correctionId: value.id, effectiveAt: recognizedAt.toISOString() },
      } });
      return value;
    });
    ok(res, correction, 201);
  } catch (error) { next(error); }
});

adminAccountingRouter.post('/purchases/:purchaseId/settlements', async (req, res, next) => {
  try {
    const { purchaseId } = routeParams(req);
    const input = z.object({ amount: positiveMoney, method: tenderMethod, reference: z.string().trim().min(1).max(191).optional(), reason }).strict().parse(req.body);
    if (['CARD', 'UPI'].includes(input.method) && !input.reference) throw new ApiError(400, 'Enter the payment reference', 'PAYMENT_REFERENCE_REQUIRED');
    const key = fingerprint({ purpose: 'supplier_settlement', purchaseId, key: requestKey(req.headers['idempotency-key']) });
    const actorId = req.auth!.userId;
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM Purchase WHERE id = ${purchaseId} FOR UPDATE`;
      const purchase = await tx.purchase.findUnique({ where: { id: purchaseId } });
      if (!purchase || purchase.status !== 'APPROVED') throw new ApiError(404, 'Approved purchase not found', 'PURCHASE_NOT_FOUND');
      const existing = await tx.supplierSettlement.findUnique({ where: { requestKey: key } });
      if (existing) {
        if (existing.actorId !== actorId || !existing.amount.eq(input.amount) || existing.method !== input.method || existing.reference !== (input.reference ?? null)) {
          throw new ApiError(409, 'The payment key was already used', 'SETTLEMENT_CONFLICT');
        }
        return { settlement: existing, created: false };
      }
      const existingPayments = await tx.supplierSettlement.aggregate({ where: { purchaseId }, _sum: { amount: true }, _count: { _all: true } });
      const purchaseJournal = await tx.accountingJournal.findUnique({ where: { kind_sourceId: { kind: 'PURCHASE', sourceId: purchaseId } }, select: { id: true } });
      if (!purchaseJournal || purchase.paymentStatus === 'PAID' || (purchase.paymentStatus === 'PARTIAL' && !existingPayments._count._all)) {
        throw new ApiError(409, 'This balance is settled or needs legacy reconciliation', 'PURCHASE_BALANCE_UNAVAILABLE');
      }
      const previouslyPaid = existingPayments._sum.amount ?? zero;
      const amount = new Prisma.Decimal(input.amount);
      if (amount.gt(purchase.total.minus(previouslyPaid))) throw new ApiError(409, 'Payment exceeds the outstanding balance', 'SETTLEMENT_EXCEEDS_BALANCE');
      const settlement = await tx.supplierSettlement.create({ data: { purchaseId, amount, method: input.method, reference: input.reference, actorId, requestKey: key } });
      const remaining = purchase.total.minus(previouslyPaid).minus(amount);
      await tx.purchase.update({ where: { id: purchaseId }, data: { paymentStatus: remaining.isZero() ? 'PAID' : 'PARTIAL' } });
      await journal(tx, { shopId: purchase.shopId, date: settlement.recordedAt, kind: 'SUPPLIER_SETTLEMENT', sourceId: settlement.id, actorId }, [
        { account: accounts.vendorPayable, debit: amount }, { account: accounts.cash, credit: amount },
      ]);
      await tx.auditLog.create({ data: {
        shopId: purchase.shopId, actorId, action: 'SUPPLIER_PAYMENT_RECORDED', module: 'FINANCE', resourceType: 'purchase', resourceId: purchaseId,
        requestId: String(req.headers['x-request-id']), reason: input.reason, afterJson: { settlementId: settlement.id, amount: amount.toFixed(2), remaining: remaining.toFixed(2) },
      } });
      return { settlement, created: true };
    });
    const { requestKey: _key, ...receipt } = result.settlement;
    ok(res, receipt, result.created ? 201 : 200);
  } catch (error) { next(error); }
});

adminAccountingRouter.get('/finance/supplier-balances', async (req, res, next) => {
  try {
    const input = financeQuery.extend({ supplierId: z.string().max(191).optional() }).parse(req.query);
    const { shopIds } = periodFor(input);
    const rows = await prisma.$queryRaw<Array<{
      id: string; name: string; shopId: string; outstanding: Prisma.Decimal; unknown: bigint;
    }>>`SELECT s.id, s.name, p.shopId, SUM(CASE
      WHEN p.paymentStatus = 'UNPAID' THEN p.total
      WHEN p.paymentStatus = 'PARTIAL' AND paid.total IS NOT NULL THEN p.total - paid.total
      ELSE 0 END) AS outstanding,
      SUM(CASE WHEN p.paymentStatus = 'PARTIAL' AND paid.total IS NULL THEN 1 ELSE 0 END) AS unknown
      FROM Purchase p JOIN Supplier s ON s.id = p.supplierId
      LEFT JOIN (SELECT purchaseId, SUM(amount) AS total FROM SupplierSettlement GROUP BY purchaseId) paid ON paid.purchaseId = p.id
      WHERE p.status = 'APPROVED' AND p.paymentStatus IN ('UNPAID','PARTIAL')
      ${shopIds.length ? Prisma.sql`AND p.shopId IN (${Prisma.join(shopIds)})` : Prisma.empty}
      ${input.supplierId ? Prisma.sql`AND s.id = ${input.supplierId}` : Prisma.empty}
      GROUP BY s.id,s.name,p.shopId ORDER BY s.name,s.id,p.shopId LIMIT ${input.limit} OFFSET ${(input.page - 1) * input.limit}`;
    ok(res, { items: rows.map((row) => ({ ...row, unknown: Number(row.unknown) })), page: input.page, limit: input.limit });
  } catch (error) { next(error); }
});

adminAccountingRouter.get('/finance/journals.csv', async (req, res, next) => {
  try {
    const { start, end, shopIds } = periodFor(financeQuery.parse(req.query));
    const entries = await prisma.accountingJournal.findMany({
      where: { date: { gte: start, lte: end }, shopId: shopIds.length ? { in: shopIds } : undefined },
      include: { lines: { orderBy: { account: 'asc' } } },
      orderBy: [{ date: 'asc' }, { id: 'asc' }],
      take: 5001,
    });
    if (entries.length > 5000) throw new ApiError(422, 'Choose a smaller period to export at most 5,000 journal entries', 'EXPORT_TOO_LARGE');
    const rows = ['Journal ID,Posted date,Branch ID,Currency,Source type,Source ID,Account,Debit,Credit'];
    for (const entry of entries) {
      for (const line of entry.lines) {
        rows.push([
          entry.id, entry.date.toISOString(), entry.shopId ?? '', entry.currency, entry.kind, entry.sourceId,
          line.account, line.debit.toFixed(2), line.credit.toFixed(2),
        ].map(csvCell).join(','));
      }
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.attachment('restaurantos-journal.csv').type('text/csv').send(rows.join('\r\n'));
  } catch (error) { next(error); }
});

adminAccountingRouter.get('/finance/items', async (req, res, next) => {
  try {
    const input = financeQuery.parse(req.query);
    const { start, end, shopIds } = periodFor(input);
    const rows = await prisma.$queryRaw<Array<{
      menuItemId: string; name: string; shopId: string; currency: string;
      units: Prisma.Decimal; grossSales: Prisma.Decimal; knownCost: Prisma.Decimal; unknown: Prisma.Decimal;
    }>>`
      SELECT s.menuItemId, MAX(s.name) AS name, o.shopId, COALESCE(ss.currency, 'INR') AS currency, SUM(s.quantity) AS units,
        SUM(s.sales) AS grossSales, SUM(COALESCE(s.ingredientsCost, 0) + COALESCE(c.adjustment, 0)) AS knownCost,
        SUM(CASE WHEN s.missingReason IS NOT NULL AND c.id IS NULL THEN 1 ELSE 0 END) AS unknown
      FROM SaleCostSnapshot s JOIN \`Order\` o ON o.id = s.orderId
      LEFT JOIN SaleCostCorrection c ON c.snapshotId = s.id
      LEFT JOIN ShopSettings ss ON ss.shopId = o.shopId
      WHERE o.recognizedAt BETWEEN ${start} AND ${end}
      ${shopIds.length ? Prisma.sql`AND o.shopId IN (${Prisma.join(shopIds)})` : Prisma.empty}
      GROUP BY s.menuItemId, o.shopId, ss.currency
      ORDER BY units DESC, s.menuItemId ASC LIMIT ${input.limit + 1} OFFSET ${(input.page - 1) * input.limit}`;
    ok(res, { items: rows.slice(0, input.limit).map((row) => ({
      ...row, unknown: Number(row.unknown), grossContributionBeforeReturns: Number(row.unknown) ? null : row.grossSales.minus(row.knownCost).toFixed(2),
    })), page: input.page, hasMore: rows.length > input.limit });
  } catch (error) { next(error); }
});

adminAccountingRouter.post('/expenses/:expenseId/settle', async (req, res, next) => {
  try {
    const { expenseId } = routeParams(req);
    const input = z.object({ method: tenderMethod, reason, reference: z.string().trim().min(1).max(191).optional() }).strict().parse(req.body);
    if (['CARD', 'UPI'].includes(input.method) && !input.reference) throw new ApiError(400, 'Enter the payment reference', 'PAYMENT_REFERENCE_REQUIRED');
    const actorId = req.auth!.userId;
    const value = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM Expense WHERE id = ${expenseId} FOR UPDATE`;
      const expense = await tx.expense.findUnique({ where: { id: expenseId } });
      if (!expense || expense.status !== 'APPROVED') throw new ApiError(404, 'Approved expense not found', 'EXPENSE_NOT_FOUND');
      if (expense.paymentStatus !== 'UNPAID') throw new ApiError(409, 'This expense is settled or requires historical reconciliation', 'EXPENSE_SETTLEMENT_UNAVAILABLE');
      const accrual = await tx.accountingJournal.findUnique({ where: { kind_sourceId: { kind: 'EXPENSE', sourceId: expenseId } }, select: { id: true } });
      if (!accrual) throw new ApiError(409, 'This expense needs historical reconciliation', 'EXPENSE_SETTLEMENT_UNAVAILABLE');
      const date = new Date();
      const updated = await tx.expense.update({ where: { id: expenseId }, data: { paymentStatus: 'PAID', paymentMethod: input.method } });
      await journal(tx, { shopId: expense.shopId, date, kind: 'EXPENSE_SETTLEMENT', sourceId: expenseId, actorId }, [
        { account: accounts.expensePayable, debit: expense.amount }, { account: accounts.cash, credit: expense.amount },
      ]);
      await tx.auditLog.create({ data: {
        shopId: expense.shopId, actorId, module: 'FINANCE', action: 'EXPENSE_SETTLED', resourceType: 'expense', resourceId: expenseId,
        requestId: String(req.headers['x-request-id']), reason: input.reason,
        beforeJson: { paymentStatus: expense.paymentStatus },
        afterJson: { paymentStatus: updated.paymentStatus, method: input.method, reference: input.reference ?? null, date: date.toISOString() },
      } });
      return updated;
    });
    ok(res, value);
  } catch (error) { next(error); }
});

adminAccountingRouter.get('/finance/journals/:journalId/source', async (req, res, next) => {
  try {
    const { journalId } = routeParams(req);
    const entry = await prisma.accountingJournal.findUnique({ where: { id: journalId }, select: { sourceId: true, kind: true, shopId: true } });
    if (!entry) throw new ApiError(404, 'Journal entry not found', 'JOURNAL_NOT_FOUND');
    const { sourceId: id, kind, shopId } = entry;
    const idScope = { id, shopId: shopId ?? undefined };
    let record: unknown;
    switch (kind) {
      case 'SALE':
        record = await prisma.order.findFirst({ where: idScope, select: {
          orderNumber: true, type: true, recognizedAt: true, subtotal: true, tax: true, total: true,
          costSnapshots: { select: { id: true, name: true, quantity: true, sales: true, ingredientsCost: true, recipeVersion: true, components: true, missingReason: true } },
        } });
        break;
      case 'COLLECTION':
        record = await prisma.payment.findFirst({ where: idScope, select: { amount: true, methodCode: true, verification: true, createdAt: true, order: { select: { orderNumber: true } } } });
        break;
      case 'PURCHASE':
        record = await prisma.purchase.findFirst({ where: idScope, select: {
          purchaseNumber: true, purchaseDate: true, subtotal: true, total: true, discount: true, tax: true, transportCost: true,
          supplier: { select: { name: true } }, items: { select: { name: true, quantity: true, unit: true, unitPrice: true, lineTotal: true } },
        } });
        break;
      case 'SUPPLIER_SETTLEMENT':
        record = await prisma.supplierSettlement.findFirst({
          where: { id, purchase: { shopId: shopId ?? undefined } },
          select: { amount: true, method: true, recordedAt: true, purchase: { select: { purchaseNumber: true, supplier: { select: { name: true } } } } },
        });
        break;
      case 'REFUND':
        record = await prisma.refund.findFirst({ where: idScope, select: { amount: true, reason: true, status: true, payoutMethod: true, reviewedAt: true } });
        break;
      case 'PAYROLL_ACCRUAL':
      case 'PAYROLL_PAYMENT':
        record = await prisma.payroll.findFirst({ where: idScope, select: { userId: true, periodStart: true, periodEnd: true, netPay: true, status: true, paidAt: true } });
        break;
      case 'EXPENSE':
      case 'EXPENSE_SETTLEMENT':
        record = await prisma.expense.findFirst({ where: { id, shopId }, select: { expenseNumber: true, expenseDate: true, amount: true, category: true, paymentStatus: true, vendorName: true } });
        break;
      case 'SALE_COST_CORRECTION':
        record = await prisma.saleCostCorrection.findFirst({ where: { id, snapshot: { order: { shopId: shopId ?? undefined } } }, select: {
          adjustment: true, reason: true, evidence: true, createdAt: true,
          snapshot: { select: { name: true, quantity: true, missingReason: true, order: { select: { orderNumber: true } } } },
        } });
        break;
      case 'TRANSFER_IN':
      case 'TRANSFER_OUT':
        record = await prisma.inventoryTransaction.findMany({ where: { sourceId: id, sourceType: 'stock_transfer' }, include: { item: { select: { name: true, unit: true, shopId: true } } } });
        break;
      default:
        record = await prisma.inventoryTransaction.findFirst({ where: { id, item: { shopId: shopId ?? undefined } }, include: { item: { select: { name: true, unit: true } } } });
    }
    if (!record) throw new ApiError(404, 'Original journal source not found', 'JOURNAL_SOURCE_NOT_FOUND');
    ok(res, { kind, record });
  } catch (error) { next(error); }
});
