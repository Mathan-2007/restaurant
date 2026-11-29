import { routeParams } from '../../utils/routeParams.js';
import { Prisma } from '@prisma/client';
import { money, stockQuantity } from '../../utils/finance.js';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { requireAuth, requireRole, requireShop } from '../../middleware/auth.js';
import { ApiError, ok } from '../../utils/api.js';

import { lockStock, recordStockAdjustment, stockItem } from '../accounting/stock.js';

import { inventoryAccountingRouter } from '../accounting/inventory.routes.js';

export const inventoryRouter = Router();
inventoryRouter.use(requireAuth);

inventoryRouter.get('/:shopId', requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    const items = await prisma.inventoryItem.findMany({ where: { shopId }, include: { transactions: { orderBy: { createdAt: 'desc' }, take: 10 } }, orderBy: { name: 'asc' } });
    if (['ADMIN', 'MANAGER'].includes(req.auth!.role)) {
      ok(res, items);
    } else {
      ok(res, items.map(({ stockValue: _stockValue, transactions, ...item }) => ({ ...item, transactions: transactions.map(({ unitCost: _unitCost, movementCost: _movementCost, valueAfter: _valueAfter, ...movement }) => movement) })));
    }
  }
  catch (error) { next(error); }
});

inventoryRouter.use(inventoryAccountingRouter);

const adjustmentSchema = z.object({ quantity: stockQuantity, type: z.enum(['ADDITION', 'USAGE', 'ADJUSTMENT', 'WASTAGE']), note: z.string().max(300).optional(), receivedValue: money.optional() });

inventoryRouter.post('/:shopId/items/:itemId/adjust', requireRole('MANAGER', 'KITCHEN_STAFF'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = adjustmentSchema.parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      await lockStock(tx, [params.itemId]);
      const item = await stockItem(tx, params.shopId, params.itemId);
      if (input.type === 'ADJUSTMENT') throw new ApiError(400, 'Use the appropriate addition, usage, or waste workflow', 'ADJUSTMENT_PENDING_APPROVAL');
      if (input.receivedValue !== undefined && (input.type !== 'ADDITION' || !['ADMIN', 'MANAGER'].includes(req.auth!.role) || !input.note?.trim())) {
        throw new ApiError(400, 'A supervisor must give a reason for a valued addition', 'STOCK_VALUE_NEEDS_REASON');
      }
      const updated = await recordStockAdjustment(tx, item, {
        quantity: new Prisma.Decimal(input.quantity), userId: req.auth!.userId, type: input.type,
        receivedValue: input.receivedValue === undefined ? undefined : new Prisma.Decimal(input.receivedValue), note: input.note,
      });
      const balance = updated.quantity;
      await tx.outboxEvent.create({ data: { type: 'inventory.updated', payload: { shopId: params.shopId, itemId: item.id, quantity: balance.toFixed(3) } } });
      await tx.auditLog.create({ data: { shopId: params.shopId, actorId: req.auth!.userId, action: 'INVENTORY_ADJUSTED', resourceType: 'inventory_item', resourceId: item.id, requestId: String(req.headers['x-request-id']), beforeJson: { quantity: item.quantity.toString() }, afterJson: { quantity: balance.toFixed(3), type: input.type, stockValue: updated.stockValue?.toFixed(2) ?? null }, reason: input.note } });
      return updated;
    });
    if (['ADMIN', 'MANAGER'].includes(req.auth!.role)) ok(res, result);
    else {
      const { stockValue: _stockValue, ...item } = result;
      ok(res, item);
    }
  } catch (error) { next(error); }
});

for (const isOpen of [true, false]) {
  inventoryRouter.post(isOpen ? '/:shopId/open' : '/:shopId/close', requireRole('MANAGER'), requireShop, async (req, res, next) => {
    try {
    const params = routeParams(req);
      const shopId = params.shopId;
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM Shop WHERE id = ${shopId} FOR UPDATE`;
        const shop = await tx.shop.findFirst({ where: { id: shopId, active: true, archivedAt: null }, select: { isOpen: true } });
        if (!shop) throw new ApiError(404, 'Active branch not found', 'BRANCH_NOT_FOUND');
        if (shop.isOpen === isOpen) return;
        if (!isOpen && await tx.order.count({ where: { shopId, status: { notIn: ['PAID', 'COMPLETED', 'CANCELLED', 'DRAFT'] } } })) {
          throw new ApiError(409, 'Cannot close while unresolved orders remain', 'UNRESOLVED_ORDERS');
        }
        await tx.shop.update({ where: { id: shopId }, data: { isOpen } });
        await tx.auditLog.create({ data: { shopId, actorId: req.auth!.userId, module: 'INVENTORY', action: isOpen ? 'SHOP_OPENED' : 'SHOP_CLOSED', resourceType: 'shop', resourceId: shopId, requestId: String(req.headers['x-request-id']), beforeJson: { isOpen: shop.isOpen }, afterJson: { isOpen } } });
        await tx.outboxEvent.create({ data: { type: 'shop.status.changed', payload: { shopId, isOpen } } });
      });
      ok(res, { isOpen });
    } catch (error) { next(error); }
  });
}
