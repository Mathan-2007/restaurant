import { summarizeManagerShops } from './managerOverview.js';
import { routeParams } from '../../utils/routeParams.js';
import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { requireAuth, requireRole, requireShop } from '../../middleware/auth.js';
import { ApiError, ok } from '../../utils/api.js';

import { upiId, upiMerchantName } from '../payments/upi.js';

export const shopsRouter = Router();

shopsRouter.use(requireAuth);

shopsRouter.get('/', async (req, res, next) => {
  try {
    const role = req.auth!.role;
    const userId = req.auth!.userId;
    const shops = role === 'MANAGER'
      ? await prisma.shop.findMany({ where: { deletedAt: null, managerAssignments: { some: { userId } } }, include: { settings: true } })
      : role === 'ADMIN'
        ? await prisma.shop.findMany({ where: { deletedAt: null }, include: { settings: true } })
        : await prisma.shop.findMany({ where: { deletedAt: null, employeeAssignments: { some: { userId } } }, include: { settings: true } });
    ok(res, shops);
  } catch (error) { next(error); }
});

shopsRouter.get('/:shopId/dashboard', requireRole('MANAGER', 'ADMIN'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const shopId = params.shopId;
    const [shop, orders, tasks, inventory, activeOrderCount] = await Promise.all([
      prisma.shop.findUnique({ where: { id: shopId }, include: { settings: true } }),
      prisma.order.groupBy({ by: ['status'], where: { shopId, createdAt: { gte: new Date(new Date().setHours(0, 0, 0, 0)) } }, _count: { _all: true }, _sum: { total: true } }),
      prisma.taskAssignment.groupBy({ by: ['status'], where: { shopId }, _count: { _all: true } }),
      prisma.inventoryItem.findMany({ where: { shopId }, take: 100 }),
      prisma.order.count({where:{shopId,status:{notIn:['COMPLETED','PAID','CANCELLED']}}}),
    ]);
    if (!shop) throw new ApiError(404, 'Shop not found', 'SHOP_NOT_FOUND');
    const inventoryAlerts = inventory.filter((item) => Number(item.quantity) < Number(item.minimum)).slice(0, 20);
    ok(res, { shop, orders, tasks, inventoryAlerts, activeOrderCount });
  } catch (error) { next(error); }
});

shopsRouter.get('/:shopId/tables', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req); ok(res, await prisma.restaurantTable.findMany({ where: { shopId: params.shopId, active: true }, orderBy: { number: 'asc' } })); }
  catch (error) { next(error); }
});

shopsRouter.get('/:shopId/settings', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const shop = await prisma.shop.findUnique({ where: { id: params.shopId }, include: { settings: true } });
    if (!shop) throw new ApiError(404, 'Shop not found', 'SHOP_NOT_FOUND');
    ok(res, { shop: { id: shop.id, code: shop.code, name: shop.name, address: shop.address, phone: shop.phone, timezone: shop.timezone }, settings: shop.settings });
  } catch (error) { next(error); }
});

const settingsSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(), address: z.string().trim().max(300).nullable().optional(), phone: z.string().trim().max(30).nullable().optional(), timezone: z.string().trim().min(2).max(80).optional(),
  upiId: upiId.nullable().optional(), upiMerchantName: upiMerchantName.nullable().optional(), paymentConfigReason: z.string().trim().min(5).max(500).optional(),
  currency: z.enum(['INR', 'USD', 'EUR', 'GBP']).optional(), takeawayStartsBeforePayment: z.boolean().optional(), dineInAvailable: z.boolean().optional(), takeawayAvailable: z.boolean().optional(),
  openingTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(), closingTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(), orderStartTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(), orderEndTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  taxPercent: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/).refine((value) => new Prisma.Decimal(value).lte(100), 'Tax rate cannot exceed 100 percent').optional(), refundApprovalRequired: z.boolean().optional(),
});

shopsRouter.patch('/:shopId/settings', requireRole('ADMIN'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = settingsSchema.parse(req.body);
    if (input.timezone) {
      try { new Intl.DateTimeFormat('en', { timeZone: input.timezone }); }
      catch { throw new ApiError(400, 'Select a valid timezone', 'SHOP_TIMEZONE_INVALID'); }
    }
    const updated = await prisma.$transaction(async (tx) => {
      const shopId = params.shopId;
      await tx.$queryRaw`SELECT id FROM Shop WHERE id = ${shopId} FOR UPDATE`;
      const before = await tx.shop.findUnique({ where: { id: shopId }, include: { settings: true } });
      if (!before) throw new ApiError(404, 'Shop not found', 'SHOP_NOT_FOUND');
      if (input.currency && input.currency !== (before.settings?.currency ?? 'INR')) {
        const records = await Promise.all([tx.order.count({ where: { shopId } }), tx.purchase.count({ where: { shopId } }), tx.payroll.count({ where: { shopId } }), tx.expense.count({ where: { shopId } }), tx.accountingJournal.count({ where: { shopId } }), tx.inventoryItem.count({ where: { shopId, quantity: { gt: 0 } } })]);
        if (records.some(Boolean)) throw new ApiError(409, 'Currency is locked once the branch has financial records', 'SHOP_CURRENCY_LOCKED');
      }
      const previousUpi = { upiId: before.settings?.upiId ?? null, upiMerchantName: before.settings?.upiMerchantName ?? null };
      const upi = {
        upiId: input.upiId === undefined ? previousUpi.upiId : input.upiId,
        upiMerchantName: input.upiMerchantName === undefined ? previousUpi.upiMerchantName : input.upiMerchantName,
      };
      const changedUpi = upi.upiId !== previousUpi.upiId || upi.upiMerchantName !== previousUpi.upiMerchantName;
      if (Boolean(upi.upiId) !== Boolean(upi.upiMerchantName)) throw new ApiError(400, 'Enter both the business UPI ID and merchant name, or clear both', 'UPI_CONFIGURATION_INCOMPLETE');
      if (upi.upiId && (input.currency ?? before.settings?.currency ?? 'INR') !== 'INR') throw new ApiError(400, 'Business UPI QR requires INR', 'UPI_CURRENCY');
      if (changedUpi && !input.paymentConfigReason) throw new ApiError(400, 'Give a reason for changing the branch payment address', 'UPI_REASON_REQUIRED');
      const shop = await tx.shop.update({ where: { id: params.shopId }, data: { ...(input.name ? { name: input.name } : {}), ...(input.address !== undefined ? { address: input.address } : {}), ...(input.phone !== undefined ? { phone: input.phone } : {}), ...(input.timezone ? { timezone: input.timezone } : {}) } });
      const settings = await tx.shopSettings.upsert({
        where: { shopId: params.shopId },
        create: { shopId: params.shopId, ...upi, currency: input.currency || 'INR', timezone: input.timezone || 'Asia/Kolkata', taxPercent: input.taxPercent || '0', takeawayStartsBeforePayment: input.takeawayStartsBeforePayment || false, dineInAvailable: input.dineInAvailable ?? true, takeawayAvailable: input.takeawayAvailable ?? true, openingTime: input.openingTime, closingTime: input.closingTime, orderStartTime: input.orderStartTime, orderEndTime: input.orderEndTime, refundApprovalRequired: input.refundApprovalRequired ?? true },
        update: { ...upi, ...(input.currency ? { currency: input.currency } : {}), ...(input.timezone ? { timezone: input.timezone } : {}), ...(input.taxPercent ? { taxPercent: input.taxPercent } : {}), ...(input.takeawayStartsBeforePayment !== undefined ? { takeawayStartsBeforePayment: input.takeawayStartsBeforePayment } : {}), ...(input.dineInAvailable !== undefined ? { dineInAvailable: input.dineInAvailable } : {}), ...(input.takeawayAvailable !== undefined ? { takeawayAvailable: input.takeawayAvailable } : {}), ...(input.openingTime !== undefined ? { openingTime: input.openingTime } : {}), ...(input.closingTime !== undefined ? { closingTime: input.closingTime } : {}), ...(input.orderStartTime !== undefined ? { orderStartTime: input.orderStartTime } : {}), ...(input.orderEndTime !== undefined ? { orderEndTime: input.orderEndTime } : {}), ...(input.refundApprovalRequired !== undefined ? { refundApprovalRequired: input.refundApprovalRequired } : {}) },
      });
      await tx.auditLog.create({ data: { shopId: params.shopId, actorId: req.auth!.userId, action: 'SHOP_SETTINGS_UPDATED', resourceType: 'shop', resourceId: params.shopId, requestId: String(req.headers['x-request-id']), beforeJson: { shop: before, settings: before.settings }, afterJson: input } });
      if (changedUpi) {
        await tx.auditLog.create({ data: {
          shopId, actorId: req.auth!.userId, module: 'PAYMENTS', action: 'BRANCH_UPI_UPDATED', resourceType: 'shop_settings', resourceId: settings.id,
          requestId: String(req.headers['x-request-id']), reason: input.paymentConfigReason, beforeJson: previousUpi, afterJson: upi,
        } });
        await tx.outboxEvent.create({ data: { type: 'payment.branch_settings.updated', payload: { shopId } } });
      }
      return { shop, settings };
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

const tableSchema = z.object({ number: z.string().trim().min(1).max(20), name: z.string().trim().max(80).optional(), diningArea: z.string().trim().min(1).max(80).default('Main Hall'), capacity: z.number().int().min(1).max(40), status: z.enum(['AVAILABLE', 'OCCUPIED', 'AWAITING_ORDER', 'ORDER_IN_PROGRESS', 'AWAITING_PAYMENT', 'PAID', 'CLEANING', 'RESERVED', 'UNAVAILABLE']).optional() });

shopsRouter.post('/:shopId/tables', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = tableSchema.parse(req.body);
    const exists = await prisma.restaurantTable.findUnique({ where: { shopId_number: { shopId: params.shopId, number: input.number } } });
    if (exists) throw new ApiError(409, 'Table number already exists in this shop', 'TABLE_EXISTS');
    const table = await prisma.$transaction(async (tx) => {
      const value = await tx.restaurantTable.create({ data: { shopId: params.shopId, number: input.number, name: input.name, diningArea: input.diningArea, capacity: input.capacity, status: input.status || 'AVAILABLE' } });
      await tx.auditLog.create({ data: { shopId: params.shopId, actorId: req.auth!.userId, action: 'TABLE_CREATED', resourceType: 'restaurant_table', resourceId: value.id, requestId: String(req.headers['x-request-id']), afterJson: input } });
      return value;
    });
    ok(res, table, 201);
  } catch (error) { next(error); }
});

const tableUpdateSchema = tableSchema.partial().omit({ number: true }).extend({ number: z.string().trim().min(1).max(20).optional() });
shopsRouter.patch('/:shopId/tables/:tableId', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = tableUpdateSchema.parse(req.body);
    const table = await prisma.restaurantTable.findFirst({ where: { id: params.tableId, shopId: params.shopId } });
    if (!table) throw new ApiError(404, 'Table not found', 'TABLE_NOT_FOUND');
    if (input.number && input.number !== table.number) {
      const exists = await prisma.restaurantTable.findUnique({ where: { shopId_number: { shopId: params.shopId, number: input.number } } });
      if (exists) throw new ApiError(409, 'Table number already exists', 'TABLE_EXISTS');
    }
    const updated = await prisma.$transaction(async (tx) => {
      const value = await tx.restaurantTable.update({ where: { id: table.id }, data: input });
      await tx.auditLog.create({ data: { shopId: params.shopId, actorId: req.auth!.userId, action: 'TABLE_UPDATED', resourceType: 'restaurant_table', resourceId: table.id, requestId: String(req.headers['x-request-id']), beforeJson: table, afterJson: input } });
      return value;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

shopsRouter.post('/:shopId/tables/:tableId/archive', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const table = await prisma.restaurantTable.findFirst({ where: { id: params.tableId, shopId: params.shopId }, include: { sessions: { where: { active: true }, include: { orders: true } } } });
    if (!table) throw new ApiError(404, 'Table not found', 'TABLE_NOT_FOUND');
    const unresolved = table.sessions.flatMap((session) => session.orders).some((order) => !['PAID', 'COMPLETED', 'CANCELLED'].includes(order.status));
    if (unresolved) throw new ApiError(409, 'Cannot archive a table with unresolved orders', 'TABLE_HAS_UNRESOLVED_ORDERS');
    const archived = await prisma.$transaction(async (tx) => {
      const value = await tx.restaurantTable.update({ where: { id: table.id }, data: { active: false, archivedAt: new Date(), status: 'UNAVAILABLE' } });
      await tx.auditLog.create({ data: { shopId: params.shopId, actorId: req.auth!.userId, action: 'TABLE_ARCHIVED', resourceType: 'restaurant_table', resourceId: table.id, requestId: String(req.headers['x-request-id']), beforeJson: table, afterJson: { active: false } } });
      return value;
    });
    ok(res, archived);
  } catch (error) { next(error); }
});

shopsRouter.get('/manager/overview', requireRole('MANAGER'), async (req, res, next) => {
  try {
    const userId = req.auth!.userId;
    const shops = await prisma.shop.findMany({ where: { active: true, archivedAt: null, managerAssignments: { some: { userId } } }, include: { settings: { select: { timezone: true, currency: true } } }, orderBy: { name: 'asc' } });
    const summaries = await summarizeManagerShops(prisma, shops);
    const totalSales = summaries.reduce((sum, item) => sum + item.today.sales, 0);
    ok(res, { shops: summaries, totals: {
      assignedShops: summaries.length,
      openShops: summaries.filter((item) => item.shop.isOpen).length,
      closedShops: summaries.filter((item) => !item.shop.isOpen).length,
      sales: totalSales,
      orders: summaries.reduce((sum, item) => sum + item.today.orders, 0),
      activeOrders: summaries.reduce((sum, item) => sum + item.today.activeOrders, 0),
      completedOrders: summaries.reduce((sum, item) => sum + item.today.completedOrders, 0),
      employeesWorking: summaries.reduce((sum, item) => sum + item.employees.working, 0),
      assignedEmployees: summaries.reduce((sum, item) => sum + item.employees.total, 0),
      assignedTasks: summaries.reduce((sum, item) => sum + item.tasks.assigned, 0),
      completedTasks: summaries.reduce((sum, item) => sum + item.tasks.completed, 0),
      ongoingTasks: summaries.reduce((sum, item) => sum + item.tasks.ongoing, 0),
      overdueTasks: summaries.reduce((sum, item) => sum + item.tasks.overdue, 0),
    } });
  } catch (error) { next(error); }
});
