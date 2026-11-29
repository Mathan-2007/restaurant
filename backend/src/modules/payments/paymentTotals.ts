import { Prisma, type Order } from '@prisma/client';
import { collectedStatuses } from '../../utils/finance.js';
import { zero } from '../accounting/journal.js';

export async function paymentTotals(tx: Prisma.TransactionClient, order: Pick<Order, 'id' | 'shopId' | 'total' | 'status' | 'recognizedAt'>) {
  const received = await tx.payment.findMany({
    where: { shopId: order.shopId, orderId: order.id, status: { in: [...collectedStatuses] } },
    select: { id: true, amount: true, status: true },
  });
  const refunds = await tx.refund.groupBy({
    by: ['paymentId'], where: { shopId: order.shopId, paymentId: { in: received.map(({ id }) => id) }, status: 'APPROVED' },
    _sum: { amount: true },
  });
  const refundedById = new Map(refunds.map(({ paymentId, _sum }) => [paymentId, _sum.amount ?? zero]));
  const collected = received.reduce((sum, payment) => {
    const refunded = refundedById.get(payment.id) ?? (payment.status === 'REFUNDED' ? payment.amount : zero);
    return sum.plus(Prisma.Decimal.max(zero, payment.amount.minus(refunded)));
  }, zero);
  const resolved = !!order.recognizedAt || ['COMPLETED', 'PAID'].includes(order.status);
  return { collected, outstanding: resolved ? zero : Prisma.Decimal.max(zero, order.total.minus(collected)) };
}

export const printableBalance = (amounts: Awaited<ReturnType<typeof paymentTotals>>) => ({
  collected: amounts.collected.toFixed(2), outstanding: amounts.outstanding.toFixed(2),
});
