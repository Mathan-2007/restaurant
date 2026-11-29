import { Prisma } from '@prisma/client';
import { ApiError } from '../../utils/api.js';

export const zero = new Prisma.Decimal(0);
const limit = new Prisma.Decimal('10000000000000000');

export function cents(value: Prisma.Decimal) {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export const accounts = {
  cash: 'CASH_CLEARING',
  deposits: 'CUSTOMER_DEPOSITS',
  legacyReceipts: 'LEGACY_RECEIPTS_CLEARING',
  legacyRefunds: 'LEGACY_REFUNDS_CLEARING',
  sales: 'SALES',
  returns: 'SALES_RETURNS',
  tax: 'SALES_TAX_PAYABLE',
  inventory: 'INVENTORY',
  transfer: 'STOCK_TRANSFER_CLEARING',
  unallocatedPurchases: 'UNALLOCATED_PURCHASES',
  vendorPayable: 'SUPPLIER_PAYABLE',
  expensePayable: 'EXPENSE_PAYABLE',
  expenses: 'OPERATING_EXPENSE',
  payroll: 'PAYROLL_EXPENSE',
  payrollPayable: 'PAYROLL_PAYABLE',
  cost: 'COST_OF_GOODS_SOLD',
  stockUsage: 'STOCK_USAGE',
  waste: 'STOCK_WASTE',
  revaluation: 'STOCK_VALUE_ADJUSTMENT',
  historicalCost: 'HISTORICAL_COST_CLEARING',
} as const;

export type Account = typeof accounts[keyof typeof accounts];
export type Posting = { account: Account; debit?: Prisma.Decimal; credit?: Prisma.Decimal };

export async function journal(
  tx: Prisma.TransactionClient,
  source: { shopId: string | null; date: Date; kind: string; sourceId: string; actorId: string },
  postings: Posting[],
) {
  const lines = postings.map(({ account, debit = zero, credit = zero }) => ({ account, debit: cents(debit), credit: cents(credit) }))
    .filter(({ debit, credit }) => !debit.isZero() || !credit.isZero());
  const totals = lines.reduce((sums, line) => ({
    debit: sums.debit.plus(line.debit),
    credit: sums.credit.plus(line.credit),
  }), { debit: zero, credit: zero });
  if (!totals.debit.eq(totals.credit) || lines.some(({ debit, credit }) => debit.lt(0) || credit.lt(0) || debit.gte(limit) || credit.gte(limit) || (!debit.isZero() && !credit.isZero()))) {
    throw new ApiError(409, 'The accounting entry does not balance or exceeds supported values', 'JOURNAL_INVALID');
  }
  if (!lines.length) return;
  const settings = source.shopId && await tx.shopSettings.findUnique({ where: { shopId: source.shopId }, select: { currency: true } });
  await tx.accountingJournal.create({ data: { ...source, currency: settings ? settings.currency : 'INR', lines: { create: lines } } });
}

export function allocate(total: Prisma.Decimal, weights: Prisma.Decimal[]) {
  const weightTotal = weights.reduce((sum, weight) => sum.plus(weight), zero);
  if (weightTotal.isZero()) {
    return weights.map((_, index) => index === 0 ? total : zero);
  }
  let cumulative = zero;
  let assigned = zero;
  return weights.map((weight) => {
    cumulative = cumulative.plus(weight);
    const nextAssigned = cents(total.times(cumulative).div(weightTotal));
    const share = nextAssigned.minus(assigned);
    assigned = nextAssigned;
    return share;
  });
}
