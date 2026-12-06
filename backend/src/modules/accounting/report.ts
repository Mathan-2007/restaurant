import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { ApiError } from '../../utils/api.js';
import { accounts, type Account, zero } from './journal.js';

const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
export const financeQuery = z.object({
  start: date.optional(),
  end: date.optional(),
  branchIds: z.string().max(18000).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export function periodFor(query: z.infer<typeof financeQuery>) {
  const end = query.end ?? new Date();
  const start = query.start ?? new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
  if (start > end) throw new ApiError(400, 'Choose a valid reporting period', 'INVALID_DATE_RANGE');
  const shopIds = [...new Set(query.branchIds?.split(',').map((id) => id.trim()).filter(Boolean) ?? [])];
  if (shopIds.length > 100) throw new ApiError(400, 'Select up to 100 branches', 'INVALID_BRANCH_FILTER');
  return { start, end, shopIds };
}

export async function financialSummary(tx: Prisma.TransactionClient, period: ReturnType<typeof periodFor>) {
  const { start, end, shopIds } = period;
  const range = { gte: start, lte: end };
  const shops = await tx.shop.findMany({
    where: { id: shopIds.length ? { in: shopIds } : undefined },
    select: { id: true, settings: { select: { currency: true } } },
  });
  if (shopIds.length && shops.length !== shopIds.length) throw new ApiError(404, 'One or more branches do not exist', 'BRANCH_NOT_FOUND');
  const currencies = new Set(shops.map((shop) => shop.settings?.currency ?? 'INR'));
  if (currencies.size > 1) throw new ApiError(422, 'Choose branches with the same currency', 'MIXED_CURRENCIES');
  const currency = currencies.values().next().value ?? 'INR';
  const where = { shopId: shopIds.length ? { in: shopIds } : undefined };
  const journalFilter = { ...where, date: range, currency };
  const [lines, unresolvedCosts, legacyOrders, unpricedWaste, unknownStock, inventory, legacyCollections, legacyPayroll, legacyExpenses, legacyRefunds, legacyPurchases, unknownRefunds] = await Promise.all([
    tx.accountingLine.groupBy({ by: ['account'], where: { journal: journalFilter }, _sum: { debit: true, credit: true } }),
    tx.saleCostSnapshot.count({ where: { missingReason: { not: null }, correction: { is: null }, order: { ...where, recognizedAt: range } } }),
    tx.order.count({ where: {
      ...where, recognizedAt: null, status: { in: ['PAID', 'COMPLETED'] },
      OR: [
        { statusHistory: { some: { status: { in: ['PAID', 'COMPLETED'] }, createdAt: range } } },
        { statusHistory: { none: { status: { in: ['PAID', 'COMPLETED'] } } }, createdAt: range },
      ],
    } }),
    tx.inventoryTransaction.count({ where: {
      item: where, type: { in: ['USAGE', 'WASTAGE'] }, movementCost: null, createdAt: range,
    } }),
    tx.inventoryItem.count({ where: { ...where, quantity: { gt: 0 }, stockValue: null } }),
    tx.inventoryItem.aggregate({ where, _sum: { stockValue: true } }),
    tx.$queryRaw<[{ count: bigint }]>`SELECT COUNT(*) AS count FROM Payment p
      WHERE p.createdAt BETWEEN ${start} AND ${end} AND p.status IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED') AND p.amount > 0
      ${shopIds.length ? Prisma.sql`AND p.shopId IN (${Prisma.join(shopIds)})` : Prisma.empty}
      AND NOT EXISTS (SELECT 1 FROM AccountingJournal j WHERE j.kind='COLLECTION' AND j.sourceId=p.id)`,
    tx.$queryRaw<[{ count: bigint }]>`SELECT COUNT(*) AS count FROM Payroll p
      WHERE p.status = 'PAID' AND p.netPay > 0 AND p.paidAt BETWEEN ${start} AND ${end}
      ${shopIds.length ? Prisma.sql`AND p.shopId IN (${Prisma.join(shopIds)})` : Prisma.empty}
      AND NOT EXISTS (SELECT 1 FROM AccountingJournal j WHERE j.kind='PAYROLL_PAYMENT' AND j.sourceId=p.id)`,
    tx.$queryRaw<[{ count: bigint }]>`SELECT COUNT(*) AS count FROM Expense e
      WHERE e.status = 'APPROVED' AND e.amount > 0 AND e.expenseDate BETWEEN ${start} AND ${end}
      ${shopIds.length ? Prisma.sql`AND e.shopId IN (${Prisma.join(shopIds)})` : Prisma.empty}
      AND NOT EXISTS (SELECT 1 FROM AccountingJournal j WHERE j.kind='EXPENSE' AND j.sourceId=e.id)`,
    tx.$queryRaw<[{ count: bigint }]>`SELECT COUNT(*) AS count FROM Refund r
      WHERE r.status = 'APPROVED' AND COALESCE(r.reviewedAt, r.createdAt) BETWEEN ${start} AND ${end} AND r.amount > 0
      ${shopIds.length ? Prisma.sql`AND r.shopId IN (${Prisma.join(shopIds)})` : Prisma.empty}
      AND NOT EXISTS (SELECT 1 FROM AccountingJournal j WHERE j.kind='REFUND' AND j.sourceId=r.id)`,
    tx.$queryRaw<[{ count: bigint }]>`SELECT COUNT(*) AS count FROM Purchase p
      WHERE p.status = 'APPROVED' AND p.purchaseDate BETWEEN ${start} AND ${end} AND p.total > 0
      ${shopIds.length ? Prisma.sql`AND p.shopId IN (${Prisma.join(shopIds)})` : Prisma.empty}
      AND NOT EXISTS (SELECT 1 FROM AccountingJournal j WHERE j.kind='PURCHASE' AND j.sourceId=p.id)`,
    tx.accountingLine.count({ where: { account: accounts.legacyRefunds, journal: journalFilter } }),
  ]);

  const totals = new Map(lines.map((line) => [line.account, line._sum]));
  const balance = (account: Account) => (totals.get(account)?.debit ?? zero).minus(totals.get(account)?.credit ?? zero);
  const grossSales = balance(accounts.sales).neg();
  const salesReturns = balance(accounts.returns);
  const netSales = grossSales.minus(salesReturns);
  const tax = balance(accounts.tax).neg();
  const cogs = balance(accounts.cost);
  const expenses = balance(accounts.expenses);
  const payroll = balance(accounts.payroll);
  const waste = balance(accounts.waste);
  const otherUsage = balance(accounts.stockUsage);
  const grossProfit = netSales.minus(cogs);
  const netProfit = grossProfit.minus(expenses).minus(payroll).minus(waste).minus(otherUsage);
  const hasSales = grossSales.gt(0);
  const knownGross = hasSales && !unresolvedCosts && !legacyOrders && !unknownRefunds && !Number(legacyRefunds[0].count);
  const knownNet = knownGross && !unpricedWaste && !Number(legacyPayroll[0].count) && !Number(legacyExpenses[0].count);
  const journalDebits = lines.reduce((sum, line) => sum.plus(line._sum.debit ?? zero), zero);
  const journalCredits = lines.reduce((sum, line) => sum.plus(line._sum.credit ?? zero), zero);
  return {
    currency, period: { start, end, branchIds: shopIds },
    sales: {
      grossSales: grossSales.toFixed(2), returns: salesReturns.toFixed(2), netSales: netSales.toFixed(2), tax: tax.toFixed(2),
      knownCogs: cogs.toFixed(2), cogs: knownGross ? cogs.toFixed(2) : null, grossProfit: knownGross ? grossProfit.toFixed(2) : null,
      netProfit: knownNet ? netProfit.toFixed(2) : null,
      netLoss: knownNet ? Prisma.Decimal.max(netProfit.neg(), zero).toFixed(2) : null,
      margin: knownNet && netSales.gt(0) ? netProfit.div(netSales).times(100).toFixed(2) : null,
    },
    expenses: { operating: expenses.toFixed(2), payroll: payroll.toFixed(2), waste: waste.toFixed(2), otherUsage: otherUsage.toFixed(2) },
    cash: {
      receipts: (totals.get(accounts.cash)?.debit ?? zero).toFixed(2),
      disbursements: (totals.get(accounts.cash)?.credit ?? zero).toFixed(2),
      net: balance(accounts.cash).toFixed(2),
    },
    stock: { currentKnownValue: (inventory._sum.stockValue ?? zero).toFixed(2), unknownItems: unknownStock },
    reconciliation: { journalDebits: journalDebits.toFixed(2), journalCredits: journalCredits.toFixed(2), balanced: journalDebits.eq(journalCredits) },
    coverage: {
      unresolvedCosts, legacyOrders, unpricedWaste, legacyCollections: Number(legacyCollections[0].count),
      legacyPayroll: Number(legacyPayroll[0].count), legacyExpenses: Number(legacyExpenses[0].count), legacyPurchases: Number(legacyPurchases[0].count),
      unknownRefunds: unknownRefunds + Number(legacyRefunds[0].count),
    },
  };
}
