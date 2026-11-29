import { Prisma, type InventoryItem } from '@prisma/client';
import { ApiError } from '../../utils/api.js';
import { accounts, cents, journal, zero } from './journal.js';

const maxQuantity = new Prisma.Decimal('1000000000');

type Unit = { family: string; ratio: number };
const units: Record<string, Unit> = Object.create(null);
for (const [names, family, ratio] of [
  [['KG', 'KILOGRAM', 'KILOGRAMS'], 'mass', 1000],
  [['G', 'GRAM', 'GRAMS'], 'mass', 1],
  [['L', 'LITRE', 'LITRES', 'LITER', 'LITERS'], 'volume', 1000],
  [['ML', 'MILLILITRE', 'MILLILITRES', 'MILLILITER', 'MILLILITERS'], 'volume', 1],
  [['PC', 'PCS', 'EACH', 'PIECE', 'PIECES'], 'count', 1],
] as const) {
  for (const name of names) units[name] = { family, ratio };
}

export function convertQuantity(quantity: Prisma.Decimal, from: string, to: string) {
  const source = from.trim().toUpperCase();
  const target = to.trim().toUpperCase();
  if (source === target) return quantity;
  const a = units[source];
  const b = units[target];
  if (!a || !b || a.family !== b.family) throw new ApiError(400, 'The ingredient units are incompatible', 'INCOMPATIBLE_STOCK_UNIT');
  const value = quantity.times(a.ratio).div(b.ratio);
  if (value.decimalPlaces() > 3) throw new ApiError(400, 'The converted ingredient quantity needs a finer stock unit', 'STOCK_UNIT_PRECISION');
  return value;
}

export async function lockStock(tx: Prisma.TransactionClient, ids: string[]) {
  const unique = [...new Set(ids)].sort();
  if (!unique.length) return;
  await tx.$queryRaw`SELECT id FROM InventoryItem WHERE id IN (${Prisma.join(unique)}) ORDER BY id FOR UPDATE`;
}

export async function stockItem(tx: Prisma.TransactionClient, shopId: string, itemId: string) {
  const item = await tx.inventoryItem.findFirst({ where: { id: itemId, shopId } });
  if (!item) throw new ApiError(404, 'Inventory item not found in this branch', 'ITEM_NOT_FOUND');
  return item;
}

type Movement = {
  userId: string;
  type: string;
  quantity: Prisma.Decimal;
  direction: 'IN' | 'OUT';
  receivedValue?: Prisma.Decimal | null;
  sourceType?: string;
  sourceId?: string;
  note?: string;
};

export async function moveStock(tx: Prisma.TransactionClient, item: InventoryItem, input: Movement) {
  const { quantity, direction, receivedValue } = input;
  if (quantity.lte(0) || quantity.decimalPlaces() > 3) throw new ApiError(400, 'Enter a positive stock quantity with at most three decimal places', 'STOCK_QUANTITY_INVALID');
  const previousValue = item.quantity.isZero() ? zero : item.stockValue;
  const balance = direction === 'IN' ? item.quantity.plus(quantity) : item.quantity.minus(quantity);
  if (balance.lt(0)) throw new ApiError(409, `Insufficient ingredient stock for ${item.name}`, 'NEGATIVE_STOCK');
  if (balance.gte(maxQuantity)) throw new ApiError(400, 'Stock exceeds the quantity limit', 'STOCK_LIMIT');

  const unitCost = direction === 'IN'
    ? receivedValue?.div(quantity) ?? null
    : previousValue?.div(item.quantity) ?? null;
  const movementCost = direction === 'IN'
    ? receivedValue ?? null
    : balance.isZero() ? previousValue : unitCost === null ? null : cents(unitCost.times(quantity));
  let valueAfter: Prisma.Decimal | null = null;
  if (balance.isZero()) valueAfter = zero;
  else if (movementCost !== null && previousValue !== null) {
    valueAfter = direction === 'IN' ? previousValue.plus(movementCost) : previousValue.minus(movementCost);
  }
  const updated = await tx.inventoryItem.update({ where: { id: item.id }, data: { quantity: balance, stockValue: valueAfter } });
  const movement = await tx.inventoryTransaction.create({ data: {
    itemId: item.id, userId: input.userId, type: input.type, quantity, balanceAfter: balance,
    movementCost, valueAfter, unitCost: unitCost?.toDecimalPlaces(9),
    sourceType: input.sourceType, sourceId: input.sourceId, note: input.note,
  } });
  return { updated, movement };
}

export async function recordStockAdjustment(
  tx: Prisma.TransactionClient, item: InventoryItem,
  args: { userId: string; quantity: Prisma.Decimal; type: 'ADDITION' | 'USAGE' | 'WASTAGE'; receivedValue?: Prisma.Decimal; note?: string },
) {
  const result = await moveStock(tx, item, { ...args, direction: args.type === 'ADDITION' ? 'IN' : 'OUT' });
  const { movementCost, id, createdAt } = result.movement;
  if (movementCost !== null) {
    const postings = args.type === 'ADDITION'
      ? [{ account: accounts.inventory, debit: movementCost }, { account: accounts.revaluation, credit: movementCost }]
      : [{ account: args.type === 'WASTAGE' ? accounts.waste : accounts.stockUsage, debit: movementCost }, { account: accounts.inventory, credit: movementCost }];
    await journal(tx, { shopId: item.shopId, date: createdAt, kind: args.type, sourceId: id, actorId: args.userId }, postings);
  }
  return result.updated;
}
