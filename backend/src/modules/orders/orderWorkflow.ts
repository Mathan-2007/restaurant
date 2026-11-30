import { Prisma, type Order, type OrderItem, type OrderStatus, type OrderType, type RoleName } from '@prisma/client';
import { ApiError } from '../../utils/api.js';

export const collectedPaymentStatuses = ['SUCCEEDED', 'PARTIALLY_REFUNDED'] as const;
export const resolvedOrderStatuses: OrderStatus[] = ['PAID', 'COMPLETED', 'CANCELLED'];
export const collectedPaymentSelection = { where: { status: { in: [...collectedPaymentStatuses] } }, select: { id: true }, take: 1 } satisfies Prisma.Order$paymentsArgs;

export function initialOrderStatus(type: OrderType, takeawayStartsBeforePayment: boolean): OrderStatus {
  return type === 'TAKEAWAY' && !takeawayStartsBeforePayment ? 'AWAITING_PAYMENT' : 'SUBMITTED';
}

const ticketTransitions: Record<string, readonly string[]> = {
  NEW: ['ACCEPTED'],
  EDITED: ['ACCEPTED'],
  ACCEPTED: ['PREPARING'],
  PREPARING: ['READY'],
  PARTIALLY_READY: ['READY'],
};

export function canTransitionTicket(from: string, to: string) {
  return ticketTransitions[from]?.includes(to) ?? false;
}

export function assertServiceTransition(order: Pick<Order, 'type' | 'status' | 'createdById'>, target: 'SERVED' | 'COMPLETED' | 'CANCELLED', role: RoleName, actorId: string, paymentCollected: boolean, hasFunds = paymentCollected) {
  const supervisor = role === 'ADMIN' || role === 'MANAGER';
  const owner = order.createdById === actorId;
  if (target === 'SERVED') {
    if (!supervisor && role !== 'WAITER') throw new ApiError(403, 'Only service staff can mark an order served', 'ORDER_ROLE');
    if (order.type === 'DINE_IN' && order.status === 'READY') return;
  } else if (target === 'COMPLETED') {
    if (!supervisor && role !== 'CASHIER' && role !== 'WAITER') throw new ApiError(403, 'Only service staff can hand over an order', 'ORDER_ROLE');
    if (order.type === 'TAKEAWAY' && order.status === 'READY' && paymentCollected) return;
  } else {
    const waiterCanCancel = role === 'WAITER' && owner && order.type === 'DINE_IN' && order.status === 'SUBMITTED';
    const cashierCanCancel = role === 'CASHIER' && owner && order.type === 'TAKEAWAY' && order.status === 'AWAITING_PAYMENT';
    if (!supervisor && !waiterCanCancel && !cashierCanCancel) throw new ApiError(403, 'You cannot cancel this order', 'ORDER_ROLE');
    if (!resolvedOrderStatuses.includes(order.status) && !hasFunds) return;
  }
  throw new ApiError(409, 'This action is unavailable at the current order or payment status', 'ORDER_TRANSITION_INVALID');
}

export async function lockOrder(tx: Prisma.TransactionClient, shopId: string, orderId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM \`Order\` WHERE id = ${orderId} AND shopId = ${shopId} FOR UPDATE`;
  if (!rows.length) throw new ApiError(404, 'Order not found', 'ORDER_NOT_FOUND');
}

async function lockTable(tx: Prisma.TransactionClient, shopId: string, tableId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM RestaurantTable WHERE id = ${tableId} AND shopId = ${shopId} AND active = TRUE FOR UPDATE`;
  if (!rows.length) throw new ApiError(404, 'Table not found', 'TABLE_NOT_FOUND');
}

export async function openOrderTableSession(tx: Prisma.TransactionClient, shopId: string, tableId?: string, tableSessionId?: string) {
  if (!tableId) {
    const session = tableSessionId && await tx.tableSession.findFirst({ where: { id: tableSessionId, active: true, table: { shopId, active: true } } });
    if (!session) throw new ApiError(404, 'Active table session not found', 'TABLE_SESSION_NOT_FOUND');
    tableId = session.tableId;
  }
  await lockTable(tx, shopId, tableId);
  const table = await tx.restaurantTable.findUniqueOrThrow({ where: { id: tableId } });
  if (!['AVAILABLE', 'OCCUPIED', 'AWAITING_ORDER', 'ORDER_IN_PROGRESS'].includes(table.status)) {
    throw new ApiError(409, 'This table is unavailable for new orders', 'TABLE_UNAVAILABLE');
  }
  let session = await tx.tableSession.findFirst({ where: { tableId, active: true }, orderBy: { openedAt: 'asc' } });
  if (tableSessionId && session?.id !== tableSessionId) throw new ApiError(409, 'The selected table session is closed', 'TABLE_SESSION_CLOSED');
  session ??= await tx.tableSession.create({ data: { tableId } });
  await tx.restaurantTable.update({ where: { id: tableId }, data: { status: 'ORDER_IN_PROGRESS' } });
  return session.id;
}

export async function finishTableSession(tx: Prisma.TransactionClient, tableSessionId: string | null, shopId: string) {
  if (!tableSessionId) return;
  const session = await tx.tableSession.findFirst({ where: { id: tableSessionId, table: { shopId } } });
  if (!session?.active) return;
  await lockTable(tx, shopId, session.tableId);
  const remaining = await tx.order.count({ where: { tableSessionId, status: { notIn: resolvedOrderStatuses } } });
  if (remaining) return;
  await tx.tableSession.updateMany({ where: { id: tableSessionId, active: true }, data: { active: false, closedAt: new Date() } });
  await tx.restaurantTable.update({ where: { id: session.tableId }, data: { status: 'CLEANING' } });
}

export async function markTableCleaned(tx: Prisma.TransactionClient, shopId: string, tableId: string) {
  await lockTable(tx, shopId, tableId);
  const active = await tx.tableSession.count({ where: { tableId, active: true } });
  const result = active ? null : await tx.restaurantTable.updateMany({ where: { id: tableId, status: 'CLEANING' }, data: { status: 'AVAILABLE' } });
  if (!result?.count) throw new ApiError(409, 'This table is not waiting for cleaning', 'TABLE_CLEANING_STATE');
  return tx.restaurantTable.findUniqueOrThrow({ where: { id: tableId } });
}

type KitchenDelta = Pick<Prisma.KitchenTicketItemUncheckedCreateWithoutTicketInput, 'orderItemId' | 'name' | 'quantity' | 'instructions' | 'previousQuantity' | 'previousInstructions' | 'changeType' | 'status'>;
type TicketOrder = Pick<Order, 'id' | 'shopId' | 'orderNumber' | 'type' | 'version'> & { items: OrderItem[] };

function textForPrinter(value: string) {
  return Array.from(value, (character) => {
    const code = character.codePointAt(0)!;
    return code < 32 || (code >= 127 && code <= 159) ? ' ' : character;
  }).join('');
}

export function renderKitchenTicket(order: Pick<Order, 'orderNumber' | 'type'>, revision: number, items: KitchenDelta[], paperWidth: number) {
  const columns = paperWidth === 58 ? 32 : 48;
  const lines = [revision > 1 ? 'EDITED KITCHEN ORDER' : 'KITCHEN ORDER TICKET', `Order: ${order.orderNumber}`, `Type: ${order.type.replace('_', ' ')}`, `Revision: ${revision}`, '-'.repeat(columns)];
  for (const item of items) {
    const prefix = item.changeType && item.changeType !== 'UNCHANGED' ? `${item.changeType}: ` : '';
    const quantity = item.previousQuantity != null && item.previousQuantity !== item.quantity ? `${item.previousQuantity} -> ${item.quantity}` : String(item.quantity);
    lines.push(`${prefix}${quantity} x ${textForPrinter(item.name)}`);
    if (item.previousInstructions && item.previousInstructions !== item.instructions) lines.push(`  Previous: ${textForPrinter(item.previousInstructions)}`);
    if (item.instructions) lines.push(`  Note: ${textForPrinter(item.instructions)}`);
    else if (item.previousInstructions && item.changeType === 'CHANGED') lines.push('  Note removed');
  }
  return lines.flatMap((line) => {
    const characters = Array.from(line);
    return Array.from({ length: Math.ceil(characters.length / columns) }, (_, index) => characters.slice(index * columns, (index + 1) * columns).join(''));
  }).join('\n');
}

export async function enqueueKitchenPrint(tx: Prisma.TransactionClient, ticket: { id: string; shopId: string; revisionNumber: number; items: KitchenDelta[] }, order: Pick<Order, 'orderNumber' | 'type'>) {
  const printer = await tx.printer.findFirst({ where: { shopId: ticket.shopId, active: true }, orderBy: { id: 'asc' } });
  if (!printer) return null;
  return tx.printJob.create({ data: { shopId: ticket.shopId, printerId: printer.id, ticketId: ticket.id, payload: renderKitchenTicket(order, ticket.revisionNumber, ticket.items, printer.paperWidth) } });
}

export async function createKitchenTicket(tx: Prisma.TransactionClient, order: TicketOrder, changes?: KitchenDelta[]) {
  const items = changes ?? order.items.map((item) => ({ orderItemId: item.id, name: item.nameSnapshot, quantity: item.quantity, instructions: item.instructions }));
  const ticket = await tx.kitchenTicket.create({
    data: { shopId: order.shopId, orderId: order.id, revisionNumber: order.version, status: changes ? 'EDITED' : 'NEW', items: { create: items } },
    include: { items: true },
  });
  await enqueueKitchenPrint(tx, ticket, order);
  await tx.outboxEvent.create({ data: { type: changes ? 'order.revised' : 'order.created', payload: { shopId: order.shopId, orderId: order.id, ticketId: ticket.id, revisionNumber: order.version, edited: !!changes } } });
  return ticket;
}
