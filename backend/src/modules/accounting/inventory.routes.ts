import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { canAccessShop, requireRole, requireShop } from '../../middleware/auth.js';
import { ApiError, ok } from '../../utils/api.js';
import { fingerprint, money, requestKey, stockQuantity } from '../../utils/finance.js';
import { routeParams } from '../../utils/routeParams.js';
import { accounts, journal, zero } from './journal.js';
import { financeQuery, periodFor } from './report.js';
import { convertQuantity, lockStock, moveStock, stockItem } from './stock.js';

export const inventoryAccountingRouter = Router();
const supervisor = requireRole('MANAGER');
const unit = z.string().trim().min(1).max(20).transform((value) => value.toUpperCase());

inventoryAccountingRouter.post('/:shopId/items', supervisor, requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    const input = z.object({
      name: z.string().trim().min(2).max(100), unit, category: z.string().trim().min(2).max(80),
      minimum: z.string().regex(/^\d{1,9}(\.\d{1,3})?$/).default('0'),
    }).strict().parse(req.body);
    const item = await prisma.$transaction(async (tx) => {
      const shops = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM Shop WHERE id = ${shopId} AND active = TRUE FOR UPDATE`;
      if (!shops.length) throw new ApiError(404, 'Active branch not found', 'BRANCH_NOT_FOUND');
      if (await tx.inventoryItem.count({ where: { shopId, name: input.name } })) throw new ApiError(409, 'An ingredient with this name already exists', 'INGREDIENT_EXISTS');
      const category = await tx.inventoryCategory.findFirst({ where: { shopId, name: input.category } })
        ?? await tx.inventoryCategory.create({ data: { shopId, name: input.category } });
      const value = await tx.inventoryItem.create({ data: { shopId, categoryId: category.id, name: input.name, unit: input.unit, quantity: 0, stockValue: 0, minimum: input.minimum } });
      await tx.inventoryTransaction.create({ data: { itemId: value.id, userId: req.auth!.userId, type: 'OPENING', quantity: 0, balanceAfter: 0, movementCost: 0, valueAfter: 0 } });
      await tx.auditLog.create({ data: { shopId, actorId: req.auth!.userId, requestId: String(req.headers['x-request-id']), module: 'INVENTORY', action: 'INGREDIENT_CREATED', resourceType: 'inventory_item', resourceId: value.id, afterJson: input } });
      return value;
    });
    ok(res, item, 201);
  } catch (error) { next(error); }
});

inventoryAccountingRouter.get('/:shopId/recipes', supervisor, requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    const { page, limit } = financeQuery.pick({ page: true, limit: true }).parse(req.query);
    const where = { category: { shopId }, active: true };
    const [menu, total] = await Promise.all([
      prisma.menuItem.findMany({ where, select: { id: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit }),
      prisma.menuItem.count({ where }),
    ]);
    const recipes = await prisma.recipe.findMany({ where: { menuItemId: { in: menu.map(({ id }) => id) } }, include: { ingredients: true } });
    ok(res, { items: menu.map((item) => ({ ...item, recipe: recipes.find((recipe) => recipe.menuItemId === item.id) ?? null })), page, limit, total });
  } catch (error) { next(error); }
});

inventoryAccountingRouter.put('/:shopId/recipes/:menuItemId', supervisor, requireShop, async (req, res, next) => {
  try {
    const { shopId, menuItemId } = routeParams(req);
    const input = z.object({
      expectedVersion: z.number().int().min(0),
      reason: z.string().trim().min(3).max(500),
      ingredients: z.array(z.object({ inventoryItemId: z.string().min(1).max(191), quantity: stockQuantity, unit })).min(1).max(50),
    }).strict().parse(req.body);
    const ids = input.ingredients.map(({ inventoryItemId }) => inventoryItemId);
    if (new Set(ids).size !== ids.length) throw new ApiError(400, 'Add each ingredient once per recipe', 'RECIPE_DUPLICATE_INGREDIENT');
    const recipe = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM MenuItem WHERE id = ${menuItemId} FOR UPDATE`;
      const item = await tx.menuItem.findFirst({ where: { id: menuItemId, category: { shopId }, active: true }, select: { id: true } });
      if (!item) throw new ApiError(404, 'Menu item not found in this branch', 'MENU_ITEM_NOT_FOUND');
      const before = await tx.recipe.findUnique({ where: { menuItemId }, include: { ingredients: true } });
      if ((before?.version ?? 0) !== input.expectedVersion) throw new ApiError(409, 'The recipe changed. Refresh before saving again.', 'RECIPE_VERSION_CONFLICT');
      for (const ingredient of input.ingredients) {
        const stock = await stockItem(tx, shopId, ingredient.inventoryItemId);
        convertQuantity(new Prisma.Decimal(ingredient.quantity), ingredient.unit, stock.unit);
      }
      const updated = await tx.recipe.upsert({
        where: { menuItemId },
        create: { menuItemId, ingredients: { create: input.ingredients } },
        update: { version: { increment: 1 }, active: true, ingredients: { deleteMany: {}, create: input.ingredients } },
        include: { ingredients: true },
      });
      await tx.auditLog.create({ data: {
        shopId, actorId: req.auth!.userId, requestId: String(req.headers['x-request-id']), module: 'INVENTORY',
        action: before ? 'RECIPE_REVISED' : 'RECIPE_CREATED', resourceType: 'recipe', resourceId: updated.id,
        reason: input.reason, beforeJson: before ? JSON.parse(JSON.stringify(before)) : undefined, afterJson: JSON.parse(JSON.stringify(updated)),
      } });
      return updated;
    });
    ok(res, recipe);
  } catch (error) { next(error); }
});

inventoryAccountingRouter.post('/:shopId/items/:itemId/valuation', requireRole('ADMIN'), requireShop, async (req, res, next) => {
  try {
    const { shopId, itemId } = routeParams(req);
    const input = z.object({
      expectedQuantity: stockQuantity,
      expectedValue: money.nullable(),
      value: money,
      reason: z.string().trim().min(5).max(500),
      evidence: z.string().trim().min(3).max(500),
    }).strict().parse(req.body);
    const actorId = req.auth!.userId;
    const updated = await prisma.$transaction(async (tx) => {
      await lockStock(tx, [itemId]);
      const item = await stockItem(tx, shopId, itemId);
      if (!item.quantity.eq(input.expectedQuantity) || (input.expectedValue === null ? item.stockValue !== null : !item.stockValue?.eq(input.expectedValue))) {
        throw new ApiError(409, 'Inventory moved or was revalued. Refresh and review the balance.', 'STOCK_CONFLICT');
      }
      const value = new Prisma.Decimal(input.value);
      const difference = value.minus(item.stockValue ?? zero);
      const result = await tx.inventoryItem.update({ where: { id: itemId }, data: { stockValue: value } });
      const movement = await tx.inventoryTransaction.create({ data: {
        itemId, userId: actorId, type: 'VALUATION', quantity: 0, balanceAfter: item.quantity, movementCost: difference.abs(),
        valueAfter: value, unitCost: value.div(item.quantity).toDecimalPlaces(9), note: input.reason,
      } });
      await journal(tx, { shopId, date: movement.createdAt, kind: 'STOCK_VALUATION', sourceId: movement.id, actorId }, [
        { account: accounts.inventory, debit: Prisma.Decimal.max(difference, zero), credit: Prisma.Decimal.max(difference.neg(), zero) },
        { account: accounts.revaluation, debit: Prisma.Decimal.max(difference.neg(), zero), credit: Prisma.Decimal.max(difference, zero) },
      ]);
      await tx.auditLog.create({ data: {
        shopId, actorId, requestId: String(req.headers['x-request-id']), module: 'INVENTORY',
        action: 'STOCK_VALUE_CORRECTED', resourceType: 'inventory_item', resourceId: itemId, reason: input.reason,
        beforeJson: { value: item.stockValue?.toString() ?? null, quantity: item.quantity.toString() },
        afterJson: { value: value.toString(), evidence: input.evidence, movementId: movement.id },
      } });
      return result;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

inventoryAccountingRouter.get('/:shopId/items/:itemId/history', supervisor, requireShop, async (req, res, next) => {
  try {
    const { shopId, itemId } = routeParams(req);
    const input = financeQuery.parse(req.query);
    const { start, end } = periodFor(input);
    const result = await prisma.$transaction(async (tx) => {
      const item = await stockItem(tx, shopId, itemId);
      const where = { itemId, createdAt: { gte: start, lte: end } };
      const orderBy = [{ createdAt: 'desc' }, { id: 'desc' }] as const;
      const previous = await tx.inventoryTransaction.findFirst({ where: { itemId, createdAt: { lt: start } }, orderBy: [...orderBy] });
      const closing = await tx.inventoryTransaction.findFirst({ where: { itemId, createdAt: { lte: end } }, orderBy: [...orderBy] });
      const [items, total, movementTotals] = await Promise.all([
        tx.inventoryTransaction.findMany({ where, orderBy: [...orderBy], skip: (input.page - 1) * input.limit, take: input.limit }),
        tx.inventoryTransaction.count({ where }),
        tx.inventoryTransaction.groupBy({ by: ['type'], where, _sum: { quantity: true, movementCost: true }, _count: { _all: true, movementCost: true } }),
      ]);
      const purchaseIds = items.filter((row) => row.sourceType === 'purchase_item' && row.sourceId).map((row) => row.sourceId!);
      const purchases = await tx.purchaseItem.findMany({ where: { id: { in: purchaseIds }, purchase: { shopId } }, include: { purchase: { select: { id: true, purchaseDate: true, purchaseNumber: true, supplier: { select: { id: true, name: true } } } } } });
      return {
        item, period: { start, end }, page: input.page, limit: input.limit, total, movementTotals,
        opening: previous ? { quantity: previous.balanceAfter, value: previous.valueAfter }
          : await tx.inventoryTransaction.count({ where: { itemId, type: 'OPENING', createdAt: { gte: start, lte: end } } }) ? { quantity: zero, value: zero } : null,
        closing: closing ? { quantity: closing.balanceAfter, value: closing.valueAfter } : null,
        items: items.map((row) => ({ ...row, purchase: purchases.find(({ id }) => id === row.sourceId) ?? null })),
      };
    });
    ok(res, result);
  } catch (error) { next(error); }
});


inventoryAccountingRouter.post('/:shopId/transfers', supervisor, requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    const input = z.object({
      itemId: z.string().min(1).max(191), destinationShopId: z.string().min(1).max(191),
      destinationItemId: z.string().min(1).max(191), quantity: stockQuantity, reason: z.string().trim().min(5).max(500),
    }).strict().parse(req.body);
    const actor = req.auth!;
    if (shopId === input.destinationShopId) throw new ApiError(400, 'Choose a different destination branch', 'TRANSFER_SAME_BRANCH');
    if (!await canAccessShop(actor.userId, actor.role, input.destinationShopId)) throw new ApiError(403, 'Destination branch is outside your workspace', 'SHOP_FORBIDDEN');
    const key = fingerprint(['inventory.transfer', actor.userId, shopId, requestKey(req.headers['idempotency-key'])]);
    const hash = fingerprint(input);
    const result = await prisma.$transaction(async (tx) => {
      const shops = [shopId, input.destinationShopId].sort();
      await tx.$queryRaw`SELECT id FROM Shop WHERE id IN (${Prisma.join(shops)}) ORDER BY id FOR UPDATE`;
      const active = await tx.shop.findMany({ where: { id: { in: shops }, active: true }, select: { settings: { select: { currency: true } } } });
      if (active.length !== 2) throw new ApiError(404, 'An active transfer branch was not found', 'BRANCH_NOT_FOUND');
      if ((active[0].settings?.currency ?? 'INR') !== (active[1].settings?.currency ?? 'INR')) throw new ApiError(400, 'Stock transfers require the same branch currency', 'TRANSFER_CURRENCY');
      const existing = await tx.idempotencyKey.findUnique({ where: { key } });
      if (existing) {
        if (existing.fingerprint !== hash) throw new ApiError(409, 'This transfer key was used for other details', 'TRANSFER_CONFLICT');
        return { data: existing.resultJson, created: false };
      }
      const entry = await tx.idempotencyKey.create({ data: { key, scope: 'inventory.transfer', actorId: actor.userId, shopId, fingerprint: hash, expiresAt: new Date(Date.now() + 86_400_000) } });
      await lockStock(tx, [input.itemId, input.destinationItemId]);
      const origin = await stockItem(tx, shopId, input.itemId);
      const destination = await stockItem(tx, input.destinationShopId, input.destinationItemId);
      if (origin.name.trim().toLowerCase() !== destination.name.trim().toLowerCase()) throw new ApiError(400, 'Select the same ingredient in both branches', 'TRANSFER_INGREDIENT_MISMATCH');
      const quantity = new Prisma.Decimal(input.quantity);
      const destinationQuantity = convertQuantity(quantity, origin.unit, destination.unit);
      const moved = await moveStock(tx, origin, { userId: actor.userId, direction: 'OUT', type: 'TRANSFER_OUT', quantity, sourceType: 'stock_transfer', sourceId: entry.id, note: input.reason });
      const { movement } = moved;
      await moveStock(tx, destination, { userId: actor.userId, direction: 'IN', type: 'TRANSFER_IN', quantity: destinationQuantity, sourceType: 'stock_transfer', sourceId: entry.id, receivedValue: movement.movementCost, note: input.reason });
      if (movement.movementCost !== null) {
        const amount = movement.movementCost;
        const source = { date: movement.createdAt, sourceId: entry.id, actorId: actor.userId };
        await journal(tx, { ...source, shopId, kind: 'TRANSFER_OUT' }, [{ account: accounts.transfer, debit: amount }, { account: accounts.inventory, credit: amount }]);
        await journal(tx, { ...source, shopId: input.destinationShopId, kind: 'TRANSFER_IN' }, [{ account: accounts.inventory, debit: amount }, { account: accounts.transfer, credit: amount }]);
      }
      const data = {
        id: entry.id, origin: { shopId, itemId: origin.id, unit: origin.unit, quantity: quantity.toString() },
        destination: { shopId: input.destinationShopId, itemId: destination.id, unit: destination.unit, quantity: destinationQuantity.toString() },
        cost: movement.movementCost?.toFixed(2) ?? null,
      };
      await tx.idempotencyKey.update({ where: { id: entry.id }, data: { resultJson: data } });
      await tx.auditLog.createMany({ data: [shopId, input.destinationShopId].map((branchId) => ({
        shopId: branchId, actorId: actor.userId, module: 'INVENTORY', action: 'STOCK_TRANSFERRED',
        resourceType: 'stock_transfer', resourceId: entry.id, requestId: String(req.headers['x-request-id']), reason: input.reason, afterJson: data,
      })) });
      await tx.outboxEvent.createMany({ data: [shopId, input.destinationShopId].map((branchId) => ({ type: 'inventory.updated', payload: { shopId: branchId } })) });
      return { data, created: true };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    ok(res, result.data, result.created ? 201 : 200);
  } catch (error) { next(error); }
});
