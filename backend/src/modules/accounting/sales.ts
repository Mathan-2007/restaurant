import { Prisma, type Order, type OrderItem } from '@prisma/client';
import { ApiError } from '../../utils/api.js';
import { accounts, cents, journal, type Posting, zero } from './journal.js';
import { convertQuantity, lockStock, moveStock } from './stock.js';

type SettledOrder = Pick<Order, 'id' | 'shopId' | 'subtotal' | 'tax' | 'total' | 'recognizedAt'> & { items: OrderItem[] };

export function refundTax(amount: Prisma.Decimal, originalTax: Prisma.Decimal, originalTotal: Prisma.Decimal) {
  return originalTotal.isZero() ? zero : cents(originalTax.times(amount).div(originalTotal));
}

export async function recognizeSale(
  tx: Prisma.TransactionClient, order: SettledOrder, actorId: string, date = new Date(),
) {
  if (order.recognizedAt) return;
  const recipes = await tx.recipe.findMany({
    where: { active: true, menuItemId: { in: order.items.map((item) => item.menuItemId) } },
    include: { ingredients: { orderBy: { id: 'asc' } } },
  });
  const recipeByMenu = new Map(recipes.map((recipe) => [recipe.menuItemId, recipe]));
  const inventoryIds = recipes.flatMap((recipe) => recipe.ingredients.map((item) => item.inventoryItemId));
  await lockStock(tx, inventoryIds);
  const stock = new Map((await tx.inventoryItem.findMany({ where: { id: { in: inventoryIds }, shopId: order.shopId } })).map((item) => [item.id, item]));
  let knownCost = zero;

  for (const item of [...order.items].sort((a, b) => a.id.localeCompare(b.id))) {
    const recipe = recipeByMenu.get(item.menuItemId);
    let lineCost = zero;
    const unknown = new Set<string>();
    const components: Prisma.InputJsonObject[] = [];
    if (!recipe?.ingredients.length) unknown.add('RECIPE_NOT_CONFIGURED');
    for (const ingredient of recipe?.ingredients ?? []) {
      const current = stock.get(ingredient.inventoryItemId);
      if (!current) {
        unknown.add('INGREDIENT_NOT_FOUND');
        components.push({ inventoryItemId: ingredient.inventoryItemId, unavailable: 'INGREDIENT_NOT_FOUND' });
        continue;
      }
      let quantity: Prisma.Decimal;
      try {
        quantity = convertQuantity(ingredient.quantity.times(item.quantity), ingredient.unit, current.unit);
        if (quantity.lte(0)) throw new ApiError(400, 'Ingredient quantity must be positive');
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        unknown.add('INVALID_INGREDIENT_UNIT_OR_QUANTITY');
        components.push({ inventoryItemId: current.id, unavailable: 'INVALID_INGREDIENT_UNIT_OR_QUANTITY' });
        continue;
      }
      if (quantity.gt(current.quantity)) {
        unknown.add('INSUFFICIENT_STOCK');
        components.push({ inventoryItemId: current.id, name: current.name, quantity: quantity.toString(), unit: current.unit, unavailable: 'INSUFFICIENT_STOCK' });
        continue;
      }
      const result = await moveStock(tx, current, {
        quantity, direction: 'OUT', type: 'SALE_USAGE', userId: actorId,
        sourceType: 'sale_recipe_ingredient', sourceId: `${item.id}:${ingredient.id}`,
      });
      stock.set(current.id, result.updated);
      const { movement } = result;
      if (movement.movementCost === null) unknown.add('UNKNOWN_INVENTORY_VALUE');
      else lineCost = lineCost.plus(movement.movementCost);
      components.push({
        inventoryItemId: current.id, name: current.name, quantity: quantity.toString(), unit: current.unit,
        unitCost: movement.unitCost?.toString() ?? null, cost: movement.movementCost?.toFixed(2) ?? null, movementId: movement.id,
      });
    }
    await tx.saleCostSnapshot.create({ data: {
      orderId: order.id, orderItemId: item.id, menuItemId: item.menuItemId, name: item.nameSnapshot, quantity: item.quantity,
      sales: item.lineTotal, ingredientsCost: lineCost, recipeVersion: recipe?.version, components,
      missingReason: unknown.size ? [...unknown].join(', ') : null,
    } });
    knownCost = knownCost.plus(lineCost);
  }

  const legacy = await tx.payment.findMany({ where: { orderId: order.id, shopId: order.shopId, status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] } }, select: { id: true, amount: true, status: true } });
  const bookedIds = new Set((await tx.accountingJournal.findMany({ where: { kind: 'COLLECTION', sourceId: { in: legacy.map((payment) => payment.id) } }, select: { sourceId: true } })).map(({ sourceId }) => sourceId));
  const priorRefunds = await tx.refund.findMany({ where: { paymentId: { in: legacy.map((payment) => payment.id) }, status: 'APPROVED', shopId: order.shopId }, select: { paymentId: true, amount: true } });
  const legacyNet = legacy.filter((payment) => !bookedIds.has(payment.id))
    .reduce((sum, payment) => {
      const refunds = priorRefunds.filter((ref) => ref.paymentId === payment.id);
      const refunded = refunds.length ? refunds.reduce((total, refund) => total.plus(refund.amount), zero)
        : payment.status === 'REFUNDED' ? payment.amount : zero;
      return sum.plus(Prisma.Decimal.max(zero, payment.amount.minus(refunded)));
    }, zero);
  const postings: Posting[] = [
    { account: accounts.deposits, debit: order.total.minus(legacyNet) },
    { account: accounts.legacyReceipts, debit: legacyNet },
    { account: accounts.sales, credit: order.subtotal },
    { account: accounts.tax, credit: order.tax },
    { account: accounts.cost, debit: knownCost },
    { account: accounts.inventory, credit: knownCost },
  ];
  await journal(tx, { shopId: order.shopId, date, kind: 'SALE', sourceId: order.id, actorId }, postings);
  await tx.order.update({ where: { id: order.id }, data: { recognizedAt: date } });
}

export async function postRefund(
  tx: Prisma.TransactionClient,
  input: { id: string; orderId: string; paymentId: string; shopId: string; amount: Prisma.Decimal; date: Date; actorId: string },
) {
  const sale = await tx.order.findFirstOrThrow({ where: { id: input.orderId, shopId: input.shopId }, select: { tax: true, total: true, recognizedAt: true } });
  const collected = await tx.accountingJournal.findUnique({ where: { kind_sourceId: { kind: 'COLLECTION', sourceId: input.paymentId } }, select: { id: true } });
  let tax = zero;
  if (sale.recognizedAt) {
    const allPayments = await tx.payment.findMany({ where: { orderId: input.orderId, shopId: input.shopId }, select: { id: true } });
    const earlierRefunds = await tx.refund.aggregate({ where: {
      paymentId: { in: allPayments.map(({ id }) => id) }, shopId: input.shopId, status: 'APPROVED',
      reviewedAt: { gte: sale.recognizedAt },
    }, _sum: { amount: true } });
    const prior = earlierRefunds._sum.amount ?? zero;
    tax = refundTax(prior.plus(input.amount), sale.tax, sale.total).minus(refundTax(prior, sale.tax, sale.total));
  }
  const debits: Posting[] = sale.recognizedAt
    ? [{ account: accounts.returns, debit: input.amount.minus(tax) }, { account: accounts.tax, debit: tax }]
    : [{ account: collected ? accounts.deposits : accounts.legacyRefunds, debit: input.amount }];
  await journal(tx, { shopId: input.shopId, date: input.date, kind: 'REFUND', sourceId: input.id, actorId: input.actorId }, [...debits, { account: accounts.cash, credit: input.amount }]);
}
