import { Prisma, type Purchase, type PurchaseItem } from '@prisma/client';
import { accounts, allocate, journal, zero } from './journal.js';
import { convertQuantity, lockStock, moveStock, stockItem } from './stock.js';

export async function receivePurchase(tx: Prisma.TransactionClient, purchase: Purchase & { items: PurchaseItem[] }, actorId: string) {
  const lines = [...purchase.items].sort((a, b) => a.id.localeCompare(b.id));
  await lockStock(tx, lines.flatMap((item) => item.inventoryItemId ? [item.inventoryItemId] : []));
  const costs = allocate(purchase.total, lines.map((item) => item.lineTotal));
  let tracked = zero;
  for (const [index, line] of lines.entries()) {
    if (!line.inventoryItemId) continue;
    const inventory = await stockItem(tx, purchase.shopId, line.inventoryItemId);
    const quantity = convertQuantity(line.quantity, line.unit, inventory.unit);
    await moveStock(tx, inventory, {
      type: 'PURCHASE', quantity, direction: 'IN', receivedValue: costs[index], userId: actorId,
      sourceType: 'purchase_item', sourceId: line.id, note: `Purchase ${purchase.purchaseNumber}`,
    });
    tracked = tracked.plus(costs[index]);
  }
  await journal(tx, { shopId: purchase.shopId, date: purchase.purchaseDate, kind: 'PURCHASE', sourceId: purchase.id, actorId }, [
    { account: accounts.inventory, debit: tracked },
    { account: accounts.unallocatedPurchases, debit: purchase.total.minus(tracked) },
    { account: purchase.paymentStatus === 'PAID' ? accounts.cash : accounts.vendorPayable, credit: purchase.total },
  ]);
}
