import { routeParams } from '../../utils/routeParams.js';
import { Prisma } from '@prisma/client';
import { collectedStatuses } from '../../utils/finance.js';
import { Router } from 'express';
import { prisma } from '../../config/database.js';
import { requireAuth, requireRole, requireShop } from '../../middleware/auth.js';
import { ok } from '../../utils/api.js';
import { recognizedSales, salesPeriod } from './salesScope.js';

export const reportsRouter = Router();
reportsRouter.use(requireAuth, requireRole('MANAGER'));

reportsRouter.get('/:shopId/sales', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const shopId = params.shopId;
    const createdAt = salesPeriod(req.query.start, req.query.end);
    const collected = { shopId, status: { in: [...collectedStatuses] }, createdAt };
    const sold = recognizedSales(shopId, createdAt);
    const [sales, collections, refunds, paymentMethods, typeBreakdown, legacyOrders] = await Promise.all([
      prisma.order.aggregate({ where: sold, _sum: { subtotal: true, tax: true }, _count: { _all: true } }),
      prisma.payment.aggregate({ where: collected, _sum: { amount: true } }),
      prisma.refund.aggregate({ where: { shopId, status: 'APPROVED', OR: [{ reviewedAt: createdAt }, { reviewedAt: null, createdAt }] }, _sum: { amount: true } }),
      prisma.payment.groupBy({ by: ['methodCode'], where: collected, _count: { _all: true }, _sum: { amount: true } }),
      prisma.order.groupBy({ by: ['type'], where: sold, _count: { _all: true } }),
      prisma.order.count({ where: {
        shopId, recognizedAt: null, status: { in: ['PAID', 'COMPLETED'] },
        OR: [
          { statusHistory: { some: { status: { in: ['PAID', 'COMPLETED'] }, createdAt } } },
          { statusHistory: { none: { status: { in: ['PAID', 'COMPLETED'] } } }, createdAt },
        ],
      } }),
    ]);
    const grossSales = sales._sum.subtotal ?? new Prisma.Decimal(0);
    const received = collections._sum.amount ?? new Prisma.Decimal(0);
    const returned = refunds._sum.amount ?? new Prisma.Decimal(0);
    ok(res, { revenue: grossSales.toFixed(2), salesTax: sales._sum.tax?.toFixed(2) ?? '0.00', grossCollections: received.toFixed(2), refunds: returned.toFixed(2), netCollections: received.minus(returned).toFixed(2), orderCount: sales._count._all, averageOrderValue: sales._count._all ? grossSales.div(sales._count._all).toFixed(2) : '0.00', paymentMethods, typeBreakdown, legacyOrders });
  } catch (error) { next(error); }
});

reportsRouter.get('/:shopId/tasks', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const [tasks, completed, overdue] = await Promise.all([
      prisma.taskAssignment.count({ where: { shopId: params.shopId } }),
      prisma.taskAssignment.count({ where: { shopId: params.shopId, status: 'COMPLETED' } }),
      prisma.taskAssignment.count({ where: { shopId: params.shopId, status: 'OVERDUE' } }),
    ]);
    ok(res, { assigned: tasks, completed, overdue, completionPercentage: tasks ? Number(((completed / tasks) * 100).toFixed(2)) : 0 });
  } catch (error) { next(error); }
});

reportsRouter.get('/:shopId/inventory', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const [items, transactions, lowStock] = await Promise.all([
      prisma.inventoryItem.findMany({ where: { shopId: params.shopId }, select: { id: true, name: true, unit: true, quantity: true, minimum: true } }),
      prisma.inventoryTransaction.findMany({ where: { item: { shopId: params.shopId } }, orderBy: { createdAt: 'desc' }, take: 100 }),
      prisma.inventoryItem.findMany({ where: { shopId: params.shopId }, select: { id: true, name: true, quantity: true, minimum: true } }),
    ]);
    ok(res, { items, transactions, lowStock: lowStock.filter((item) => Number(item.quantity) < Number(item.minimum)) });
  } catch (error) { next(error); }
});

reportsRouter.get('/:shopId/kitchen', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const tickets = await prisma.kitchenTicket.findMany({ where: { shopId: params.shopId }, include: { items: true, order: { select: { createdAt: true, status: true } } }, orderBy: { createdAt: 'desc' }, take: 500 });
    const elapsedMinutes = tickets.map((ticket) => (Date.now() - ticket.createdAt.getTime()) / 60000);
    ok(res, { ticketCount: tickets.length, delayedTickets: elapsedMinutes.filter((elapsed) => elapsed > 30).length, averageAgeMinutes: tickets.length ? Number((elapsedMinutes.reduce((sum, value) => sum + value, 0) / tickets.length).toFixed(2)) : 0, items: tickets.flatMap((ticket) => ticket.items).slice(0, 100) });
  } catch (error) { next(error); }
});
