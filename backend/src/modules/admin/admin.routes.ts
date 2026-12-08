import { requireAdminAuthority, OWNER_EMAIL } from '../../utils/adminAuthority.js';
import { Router } from 'express';
import argon2 from 'argon2';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { permissionActions, permissionModules, requireAuth, requireRole } from '../../middleware/auth.js';
import { ApiError, ok } from '../../utils/api.js';
import { randomUUID } from 'node:crypto';
import { Decimal } from 'decimal.js';
import { collectedStatuses, fingerprint, money, requestKey, stockQuantity } from '../../utils/finance.js';
import { Prisma } from '@prisma/client';
import { assignedShopIds, replaceUserShops, safeUserFields, validateUserShops } from '../../utils/user.js';
import { isSecretField, sanitizeAuditValue } from '../../utils/audit.js';

import { accounts, journal } from '../accounting/journal.js';
import { receivePurchase } from '../accounting/procurement.js';
import { convertQuantity } from '../accounting/stock.js';

import { adminAccountingRouter } from '../accounting/admin.routes.js';
import { financialSummary } from '../accounting/report.js';

import { explorerRouter } from './explorer.routes.js';
import { auditRouter } from './audit.routes.js';
import { processWorkerHealth } from '../../jobs/workerHealth.js';

export const adminRouter = Router();
adminRouter.use(requireAuth, requireRole('ADMIN'));
adminRouter.use(adminAccountingRouter, auditRouter, explorerRouter);

const audit = (req: any, shopId: string | null, action: string, module: string, resourceType: string, resourceId: string, beforeJson?: unknown, afterJson?: unknown, reason?: string, tx: Prisma.TransactionClient = prisma) => tx.auditLog.create({ data: { shopId, actorId: req.auth?.userId, action, module, resourceType, resourceId, requestId: String(req.headers['x-request-id']), ipAddress: req.ip, userAgent: req.get('user-agent')?.slice(0, 500), reason, beforeJson: sanitizeAuditValue(beforeJson), afterJson: sanitizeAuditValue(afterJson) } });
const publicPurchase = <T extends { requestKey?: string | null; requestFingerprint?: string | null }>(purchase: T) => {
  const { requestKey: _requestKey, requestFingerprint: _requestFingerprint, ...value } = purchase;
  return value;
};

adminRouter.get('/dashboard', async (req, res, next) => {
  try {
    const start = typeof req.query.start === 'string' ? new Date(req.query.start) : new Date(new Date().setHours(0, 0, 0, 0));
    const end = typeof req.query.end === 'string' ? new Date(req.query.end) : new Date();
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start > end) throw new ApiError(400, 'Enter a valid date range', 'INVALID_DATE_RANGE');
    const shopIds = typeof req.query.branchIds === 'string' ? req.query.branchIds.split(',').filter(Boolean) : undefined;
    const shopFilter = shopIds?.length ? { in: shopIds } : undefined;
    const timezone = typeof req.query.timezone === 'string' ? req.query.timezone : 'Asia/Kolkata';
    let calendar: Intl.DateTimeFormat;
    try { calendar = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }); }
    catch { throw new ApiError(400, 'Choose a valid reporting timezone', 'INVALID_TIMEZONE'); }
    const range = { gte: start, lte: end };
    const where = { shopId: shopFilter };
    const [shops, users, orders, recognizedOrders, payments, purchases, expenses, paidPayroll, inventoryCount, lowStock, tasks, refunds, auditCount, accounting] = await Promise.all([
      prisma.shop.findMany({ where: { deletedAt: null, ...(shopIds?.length ? { id: shopFilter } : {}) }, select: { id: true, isOpen: true, active: true, settings: { select: { currency: true } } } }),
      prisma.user.groupBy({ by: ['status'], where: { archivedAt: null }, _count: { _all: true } }),
      prisma.order.groupBy({ by: ['status', 'type'], where: { ...where, createdAt: range }, _count: { _all: true } }),
      prisma.order.findMany({ where: { ...where, recognizedAt: range }, select: { subtotal: true, recognizedAt: true } }),
      prisma.payment.groupBy({ by: ['status', 'methodCode'], where: { ...where, createdAt: range }, _count: { _all: true }, _sum: { amount: true } }),
      prisma.purchase.aggregate({ where: { ...where, purchaseDate: range, status: 'APPROVED' }, _sum: { total: true } }),
      prisma.expense.findMany({ where: { ...where, expenseDate: range, status: 'APPROVED' }, select: { amount: true, expenseDate: true } }),
      prisma.payroll.findMany({ where: { ...where, paidAt: range, status: 'PAID' }, select: { netPay: true, paidAt: true } }),
      prisma.inventoryItem.count({ where }),
      prisma.inventoryItem.count({ where: { ...where, quantity: { lt: prisma.inventoryItem.fields.minimum } } }),
      prisma.taskAssignment.groupBy({ by: ['status'], where, _count: { _all: true } }),
      prisma.refund.aggregate({ where: { ...where, status: 'APPROVED', OR: [{ reviewedAt: range }, { reviewedAt: null, createdAt: range }] }, _sum: { amount: true } }),
      prisma.auditLog.count({ where: { createdAt: range } }),
      prisma.$transaction((tx) => financialSummary(tx, { start, end, shopIds: shopIds ?? [] })),
    ]);

    const currencies = new Set(shops.map((shop) => shop.settings?.currency ?? 'INR'));
    if (currencies.size > 1) throw new ApiError(422, 'Select branches that use the same currency to compare financial totals', 'MIXED_CURRENCIES');
    const currency = currencies.values().next().value ?? 'INR';
    const successfulPayments = payments.filter((payment) => collectedStatuses.some((status) => payment.status === status));
    const collections = successfulPayments.reduce((sum, payment) => sum.plus(payment._sum.amount?.toString() ?? '0'), new Decimal(0));
    const purchaseCost = new Decimal(purchases._sum.total?.toString() ?? '0');
    const operatingExpenses = expenses.reduce((sum, expense) => sum.plus(expense.amount.toString()), new Decimal(0));
    const payrollExpenses = paidPayroll.reduce((sum, item) => sum.plus(item.netPay.toString()), new Decimal(0));
    const totalExpenses = operatingExpenses.plus(payrollExpenses);
    const refundTotal = new Decimal(refunds._sum.amount?.toString() ?? '0');
    const countRows = (rows: {_count: {_all: number}}[]) => rows.reduce((sum, row) => sum + row._count._all, 0);
    const days = new Map<string, { sales: Decimal; expenses: Decimal }>();
    function add(date: Date, field: 'sales' | 'expenses', amount: string) {
      const parts = Object.fromEntries(calendar.formatToParts(date).map(({ type, value }) => [type, value]));
      const day = `${parts.year}-${parts.month}-${parts.day}`;
      const row = days.get(day) ?? { sales: new Decimal(0), expenses: new Decimal(0) };
      row[field] = row[field].plus(amount);
      days.set(day, row);
    }
    recognizedOrders.forEach((order) => add(order.recognizedAt!, 'sales', order.subtotal.toString()));
    expenses.forEach((expense) => add(expense.expenseDate, 'expenses', expense.amount.toString()));
    paidPayroll.forEach((row) => { if (row.paidAt) add(row.paidAt, 'expenses', row.netPay.toString()); });
    const series = [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, row]) => ({
      date, sales: row.sales.toFixed(2), expenses: row.expenses.toFixed(2),
    }));

    ok(res, {
      period: { start, end, timezone },
      currency,
      branches: { total: shops.length, active: shops.filter((shop) => shop.active).length, open: shops.filter((shop) => shop.isOpen).length, closed: shops.filter((shop) => shop.active && !shop.isOpen).length },
      employees: { total: countRows(users), active: countRows(users.filter(user => user.status === 'ACTIVE')) },
      series,
      sales: { grossSales: accounting.sales.grossSales, salesTax: accounting.sales.tax, collections: collections.toFixed(2), grossProfit: accounting.sales.grossProfit, netProfit: accounting.sales.netProfit, profitMargin: accounting.sales.margin, refunds: refundTotal.toFixed(2), netCollections: collections.minus(refundTotal).toFixed(2), averageOrderValue: recognizedOrders.length ? new Decimal(accounting.sales.grossSales).div(recognizedOrders.length).toFixed(2) : '0.00' },
      orders: { total: countRows(orders), completed: countRows(orders.filter((order) => ['PAID', 'COMPLETED'].includes(order.status))), pending: countRows(orders.filter((order) => ['SUBMITTED', 'ACCEPTED', 'PREPARING', 'READY', 'AWAITING_PAYMENT'].includes(order.status))), cancelled: countRows(orders.filter((order) => order.status === 'CANCELLED')), dineIn: countRows(orders.filter((order) => order.type === 'DINE_IN')), takeaway: countRows(orders.filter((order) => order.type === 'TAKEAWAY')) },
      payments: { pending: countRows(payments.filter((payment) => payment.status === 'PENDING')), succeeded: countRows(successfulPayments), byMethod: Object.entries(successfulPayments.reduce((acc: Record<string, Decimal>, payment) => { acc[payment.methodCode] = (acc[payment.methodCode] || new Decimal(0)).plus(payment._sum.amount?.toString() ?? '0'); return acc; }, {})).map(([method, amount]) => ({ method, amount: amount.toFixed(2) })) },
      expenses: { purchases: purchaseCost.toFixed(2), operating: operatingExpenses.toFixed(2), payroll: payrollExpenses.toFixed(2), total: totalExpenses.toFixed(2) },
      inventory: { items: inventoryCount, lowStock, valuationUnavailable: accounting.stock.unknownItems > 0 },
      tasks: { completed: countRows(tasks.filter((task) => task.status === 'COMPLETED')), pending: countRows(tasks.filter((task) => task.status !== 'COMPLETED' && task.status !== 'CANCELLED')), overdue: countRows(tasks.filter((task) => task.status === 'OVERDUE')) },
      accounting,
      auditCount,
    });
  } catch (error) { next(error); }
});

adminRouter.get('/branches', async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const page = Math.max(1, Number(req.query.page || 1));
    const take = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
    const where: Prisma.ShopWhereInput = { deletedAt: null, ...(search ? { OR: [{ name: { contains: search } }, { code: { contains: search } }] } : {}) };
    const [items, total] = await Promise.all([prisma.shop.findMany({ where, include: { settings: true, managerAssignments: { include: { user: { select: safeUserFields } } }, employeeAssignments: true, tables: true }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * take, take }), prisma.shop.count({ where })]);
    ok(res, { items, pagination: { page, limit: take, total, pages: Math.ceil(total / take) } });
  } catch (error) { next(error); }
});

const branchSchema = z.object({ code: z.string().trim().min(2).max(20), name: z.string().trim().min(2).max(120), address: z.string().trim().max(300).optional(), phone: z.string().trim().max(30).optional(), timezone: z.string().trim().min(2).max(80).refine((timezone) => { try { new Intl.DateTimeFormat('en', { timeZone: timezone }); return true; } catch { return false; } }, 'Select a valid timezone').default('Asia/Kolkata') });
adminRouter.post('/branches', async (req, res, next) => {
  try {
    const input = branchSchema.parse(req.body);
    if (await prisma.shop.findUnique({ where: { code: input.code } })) throw new ApiError(409, 'Branch code already exists', 'BRANCH_CODE_EXISTS');
    const branch = await prisma.$transaction(async (tx) => {
      const value = await tx.shop.create({ data: { code: input.code, name: input.name, address: input.address, phone: input.phone, timezone: input.timezone, settings: { create: { timezone: input.timezone } } } });
      await audit(req, value.id, 'BRANCH_CREATED', 'BRANCHES', 'shop', value.id, undefined, input, undefined, tx);
      return value;
    });
    ok(res, branch, 201);
  } catch (error) { next(error); }
});

adminRouter.patch('/branches/:branchId', async (req, res, next) => {
  try {
    const input = branchSchema.partial().strict().parse(req.body);
    if (req.body.timezone === undefined) delete input.timezone;
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM Shop WHERE id = ${req.params.branchId} FOR UPDATE`;
      const before = await tx.shop.findUnique({ where: { id: req.params.branchId } });
      if (!before || before.deletedAt) throw new ApiError(404, 'Branch not found', 'BRANCH_NOT_FOUND');
      const value = await tx.shop.update({ where: { id: before.id }, data: input });
      await audit(req, before.id, 'BRANCH_UPDATED', 'BRANCHES', 'shop', before.id, before, input, undefined, tx);
      return value;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

adminRouter.post('/branches/:branchId/archive', async (req, res, next) => {
  try {
    const input = z.object({ reason: z.string().trim().min(3).max(500), active: z.boolean().default(false) }).parse(req.body);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM Shop WHERE id = ${req.params.branchId} FOR UPDATE`;
      const before = await tx.shop.findUnique({ where: { id: req.params.branchId } });
      if (!before || before.deletedAt) throw new ApiError(404, 'Branch not found', 'BRANCH_NOT_FOUND');
      if (!input.active && await tx.order.count({ where: { shopId: before.id, status: { notIn: ['PAID', 'COMPLETED', 'CANCELLED', 'DRAFT'] } } })) {
        throw new ApiError(409, 'Branch has unresolved operations', 'BRANCH_UNRESOLVED');
      }
      const branch = await tx.shop.update({ where: { id: before.id }, data: { active: input.active, archivedAt: input.active ? null : new Date(), isOpen: input.active } });
      await audit(req, before.id, input.active ? 'BRANCH_RESTORED' : 'BRANCH_ARCHIVED', 'BRANCHES', 'shop', before.id, before, { active: input.active }, input.reason, tx);
      await tx.outboxEvent.create({ data: { type: 'shop.updated', payload: { shopId: before.id } } });
      return branch;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

adminRouter.get('/branches/:branchId/deletion-blockers', async (req,res,next)=>{
  try {
    const shopId=req.params.branchId;
    const [orders,tasks,payments,refunds]=await Promise.all([
      prisma.order.findMany({where:{shopId,status:{notIn:['PAID','COMPLETED','CANCELLED','DRAFT']}},select:{id:true,orderNumber:true,status:true,total:true,confirmedTotal:true,payments:{where:{status:{in:['SUCCEEDED','PARTIALLY_REFUNDED','PENDING']}},select:{id:true,status:true},take:1}},take:100}),
      prisma.taskAssignment.findMany({where:{shopId,status:{notIn:['COMPLETED','CANCELLED','REJECTED']},OR:[{scheduledEnd:{gt:new Date()}},{status:'AWAITING_APPROVAL'}]},select:{id:true,title:true,status:true},take:100}),
      prisma.payment.count({where:{shopId,status:'PENDING'}}),prisma.refund.count({where:{shopId,status:'PENDING'}})
    ]);
    ok(res,{orders:orders.map(({payments,confirmedTotal,...order})=>({...order,canCancel:!payments.length && !(confirmedTotal?.gt(0))})),tasks,payments,refunds});
  }catch(error){next(error);}
});
const deletionReason = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

/** Remove a branch from operations without cascading away historical records. */
adminRouter.delete('/branches/:branchId', async (req, res, next) => {
  try {
    const { reason } = deletionReason.parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      const branchId = req.params.branchId;
      await tx.$queryRaw`SELECT id FROM Shop WHERE id = ${branchId} FOR UPDATE`;
      const before = await tx.shop.findUnique({ where: { id: branchId } });
      if (!before) throw new ApiError(404, 'Branch not found', 'BRANCH_NOT_FOUND');
      if (before.deletedAt) return { id: branchId, deleted: true };
      const now = new Date();
      // Do not abandon in-flight financial or scheduled work.
      const [orders, payments, refunds, tasks] = await Promise.all([
        tx.order.count({ where: { shopId: branchId, status: { notIn: ['PAID', 'COMPLETED', 'CANCELLED', 'DRAFT'] } } }),
        tx.payment.count({ where: { shopId: branchId, status: 'PENDING' } }),
        tx.refund.count({ where: { shopId: branchId, status: 'PENDING' } }),
        tx.taskAssignment.count({ where: { shopId: branchId, status: { notIn: ['COMPLETED', 'CANCELLED', 'REJECTED'] }, OR: [{ scheduledEnd: { gt: now } }, { status: 'AWAITING_APPROVAL' }] } }),
      ]);
      const unresolved = [orders && `${orders} order${orders === 1 ? '' : 's'}`, payments && `${payments} payment${payments === 1 ? '' : 's'}`, refunds && `${refunds} refund${refunds === 1 ? '' : 's'}`, tasks && `${tasks} current/upcoming tasks`].filter(Boolean).join(', ');
      if (unresolved) throw new ApiError(409, `Resolve ${unresolved} before deleting this branch.`, 'BRANCH_UNRESOLVED');
      await tx.shop.update({ where: { id: branchId }, data: { active: false, isOpen: false, archivedAt: before.archivedAt ?? now, deletedAt: now } });
      await tx.taskSchedule.updateMany({ where: { shopId: branchId, active: true }, data: { active: false } });
      await tx.managerShopAssignment.deleteMany({ where: { shopId: branchId } });
      await tx.employeeShopAssignment.deleteMany({ where: { shopId: branchId } });
      await tx.user.updateMany({ where: { shopId: branchId }, data: { shopId: null } });
      await audit(req, branchId, 'BRANCH_DELETED', 'BRANCHES', 'shop', branchId, before, { active: false, deletedAt: now.toISOString() }, reason, tx);
      await tx.outboxEvent.create({ data: { type: 'shop.updated', payload: { shopId: branchId } } });
      return { id: branchId, deleted: true };
    }, { maxWait: 15_000, timeout: 30_000 });
    ok(res, result);
  } catch (error) { next(error); }
});

// Assignment is additive, not a replacement of a manager's other branches.
const branchEmployeeSelect = {
  ...safeUserFields,
  employeeAssignments: { include: { shop: { select: { id: true, name: true } } } },
  managerAssignments: { include: { shop: { select: { id: true, name: true } } } },
} satisfies Prisma.UserSelect;

adminRouter.get('/branches/:branchId/eligible-employees', async (req, res, next) => {
  try {
    const branchId = req.params.branchId;
    const { search, role, page, limit } = z.object({
      search: z.string().trim().max(191).default(''),
      role: z.enum(['MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_STAFF', 'OUTLET']).optional(),
      page: z.coerce.number().int().min(1).max(100000).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(30),
    }).parse(req.query);
    const branch = await prisma.shop.findUnique({ where: { id: branchId }, select: { active: true, archivedAt: true, deletedAt: true } });
    if (!branch || branch.deletedAt) throw new ApiError(404, 'Branch not found', 'BRANCH_NOT_FOUND');
    if (!branch.active || branch.archivedAt) throw new ApiError(409, 'Restore this branch first', 'BRANCH_ARCHIVED');
    const where: Prisma.UserWhereInput = {
      status: 'ACTIVE', archivedAt: null,
      AND: [
        role ? { role: { name: role } } : {},
        search ? { OR: [{ fullName: { contains: search } }, { email: { contains: search } }] } : {},
        { OR: [
          { role: { name: 'MANAGER' }, managerAssignments: { none: { shopId: branchId } }, employeeAssignments: { none: { shopId: branchId } } },
          { role: { name: { in: ['CASHIER', 'WAITER', 'KITCHEN_STAFF', 'OUTLET'] } }, employeeAssignments: { none: {} }, managerAssignments: { none: {} } },
        ] },
      ],
    };
    const [items, total] = await Promise.all([
      prisma.user.findMany({ where, select: branchEmployeeSelect, orderBy: [{ fullName: 'asc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit }),
      prisma.user.count({ where }),
    ]);
    ok(res, { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { next(error); }
});

adminRouter.post('/branches/:branchId/assign-employee', async (req, res, next) => {
  try {
    const branchId = req.params.branchId;
    const { userId } = z.object({ userId: z.string().min(1).max(191) }).strict().parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      // Same user lock as both existing user update endpoints. Lock the target
      // branch too so archiving cannot race an assignment.
      await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM Shop WHERE id = ${branchId} FOR UPDATE`;
      const branch = await tx.shop.findUnique({ where: { id: branchId }, select: { active: true, archivedAt: true, deletedAt: true } });
      if (!branch || branch.deletedAt) throw new ApiError(404, 'Branch not found', 'BRANCH_NOT_FOUND');
      if (!branch.active || branch.archivedAt) throw new ApiError(409, 'Restore this branch first', 'BRANCH_ARCHIVED');
      const employee = await tx.user.findUnique({ where: { id: userId }, select: branchEmployeeSelect });
      if (!employee) throw new ApiError(404, 'Employee not found', 'USER_NOT_FOUND');
      if (employee.archivedAt || employee.status !== 'ACTIVE' || employee.role.name === 'ADMIN') throw new ApiError(409, 'Choose an active employee', 'EMPLOYEE_NOT_ELIGIBLE');
      const assignments = [...employee.managerAssignments, ...employee.employeeAssignments];
      // Safe retries: a previously completed assignment has no new mutation.
      if (assignments.some(row => row.shopId === branchId)) return employee;
      if (employee.role.name !== 'MANAGER' && assignments.length) throw new ApiError(409, 'Employee is already assigned to another branch', 'EMPLOYEE_ALREADY_ASSIGNED');
      if (employee.role.name === 'MANAGER') await tx.managerShopAssignment.create({ data: { userId, shopId: branchId } });
      else await tx.employeeShopAssignment.create({ data: { userId, shopId: branchId } });
      await audit(req, branchId, 'EMPLOYEE_BRANCH_ASSIGNED', 'USERS', 'user', userId, { shopIds: assignments.map(row => row.shopId) }, { shopIds: [...assignments.map(row => row.shopId), branchId] }, 'Assign existing employee to branch', tx);
      return tx.user.findUniqueOrThrow({ where: { id: userId }, select: branchEmployeeSelect });
    }, { maxWait: 15_000, timeout: 30_000 });
    ok(res, result);
  } catch (error) { next(error); }
});

adminRouter.get('/users', async (req, res, next) => {
  try {
    const { search, role, status, branchId, page, limit: take } = z.object({
      search: z.string().trim().max(191).default(''),
      role: z.enum(['ADMIN', 'MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_STAFF', 'OUTLET']).optional(),
      status: z.enum(['ACTIVE', 'INACTIVE', 'LOCKED']).optional(),
      branchId: z.string().max(191).optional(),
      page: z.coerce.number().int().min(1).max(100000).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(20),
    }).parse(req.query);
    const where: Prisma.UserWhereInput = {
      AND: [
        search ? { OR: [{ fullName: { contains: search } }, { email: { contains: search } }] } : {},
        branchId ? { OR: [{ employeeAssignments: { some: { shopId: branchId } } }, { managerAssignments: { some: { shopId: branchId } } }] } : {},
      ],
      role: role ? { name: role } : undefined,
      deletedAt: null,
      status,
    };
    const [items, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          ...safeUserFields,
          profile: true,
          employeeAssignments: { include: { shop: true } },
          managerAssignments: { include: { shop: true } },
          sessions: { where: { revokedAt: null, mobileAccessHash: {not:null} }, select: { expiresAt: true, createdAt: true, userAgent: true }, },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * take,
        take,
      }),
      prisma.user.count({ where }),
    ]);
    ok(res, { items, pagination: { page, limit: take, total, pages: Math.ceil(total / take) } });
  } catch (error) { next(error); }
});

const adminUserSchema = z.object({ fullName: z.string().trim().min(2).max(100), email: z.string().email().transform((value) => value.toLowerCase()), phone: z.string().trim().max(30).optional(), role: z.enum(['ADMIN', 'MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_STAFF', 'OUTLET']), password: z.string().min(12).max(128).optional(), shopIds: z.array(z.string()).default([]), status: z.enum(['ACTIVE', 'INACTIVE', 'LOCKED']).default('ACTIVE'), forcePasswordChange: z.boolean().default(false), reason: z.string().trim().min(3).max(500).optional() });
adminRouter.post('/users', async (req, res, next) => {
  try {
    const input = adminUserSchema.parse(req.body);
    if (input.email === OWNER_EMAIL) throw new ApiError(403,'The Super Admin identity is reserved','OWNER_PROTECTED');
    await requireAdminAuthority(prisma,req.auth!.userId,undefined,input.role);
    if (await prisma.user.findUnique({ where: { email: input.email } })) throw new ApiError(409, 'Email already exists', 'EMAIL_EXISTS');
    const role = await prisma.role.findUnique({ where: { name: input.role } });
    if (!role) throw new ApiError(400, 'Invalid role', 'INVALID_ROLE');
    const passwordHash = await argon2.hash(input.password || 'Temporary-' + randomUUID(), { type: argon2.argon2id });
    const created = await prisma.$transaction(async (tx) => {
      await validateUserShops(tx, input.role, input.shopIds, true);
      const value = await tx.user.create({
        data: { fullName: input.fullName, email: input.email, phone: input.phone, status: input.status, forcePasswordChange: input.forcePasswordChange, passwordHash, roleId: role.id, profile: { create: {} } },
        select: safeUserFields,
      });
      await replaceUserShops(tx, value.id, input.role, input.shopIds);
      await audit(req, input.shopIds[0] || null, 'USER_CREATED', 'USERS', 'user', value.id, undefined, { email: value.email, role: input.role, shopIds: input.shopIds }, input.reason, tx);
      return value;
    });
    ok(res, created, 201);
  } catch (error) { next(error); }
});

adminRouter.patch('/users/:userId', async (req, res, next) => {
  try {
    const input = z.object({ fullName: z.string().trim().min(2).max(100).optional(), phone: z.string().trim().max(30).optional(), role: z.enum(['ADMIN', 'MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_STAFF', 'OUTLET']).optional(), status: z.enum(['ACTIVE', 'INACTIVE', 'LOCKED']).optional(), forcePasswordChange: z.boolean().optional(), shopIds: z.array(z.string()).optional(), reason: z.string().trim().min(3).max(500).optional() }).parse(req.body);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM \`Role\` WHERE name = 'ADMIN' FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${req.params.userId} FOR UPDATE`;
      const before = await tx.user.findUnique({ where: { id: req.params.userId }, select: { ...safeUserFields, deletedAt: true, employeeAssignments: true, managerAssignments: true } });
      if (!before || before.deletedAt) throw new ApiError(404, 'User not found', 'USER_NOT_FOUND');
      await requireAdminAuthority(tx,req.auth!.userId,before,input.role);
      const roleName = input.role ?? before.role.name;
      const roleChanged = roleName !== before.role.name;
      if (before.role.name === 'ADMIN' && before.status === 'ACTIVE' && !before.archivedAt
        && (roleChanged || (input.status && input.status !== 'ACTIVE'))) {
        const activeAdmins = await tx.user.count({ where: { role: { name: 'ADMIN' }, status: 'ACTIVE', archivedAt: null } });
        if (activeAdmins <= 1) throw new ApiError(409, 'Cannot remove the last active administrator', 'LAST_ADMIN');
      }
      if (roleChanged || input.shopIds) {
        const shopIds = input.shopIds ?? (roleName === 'ADMIN' ? [] : assignedShopIds(before));
        await validateUserShops(tx, roleName, shopIds, true);
        await replaceUserShops(tx, before.id, roleName, shopIds);
      }
      const value = await tx.user.update({
        where: { id: before.id },
        data: { fullName: input.fullName, phone: input.phone, status: input.status, forcePasswordChange: input.forcePasswordChange, role: roleChanged ? { connect: { name: roleName } } : undefined },
        select: safeUserFields,
      });
      if (input.status !== undefined && input.status !== 'ACTIVE') {
        await tx.session.updateMany({ where: { userId: before.id, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      await audit(req, input.shopIds?.[0] || null, 'USER_UPDATED', 'USERS', 'user', before.id, before, input, input.reason, tx);
      return value;
    }, { maxWait: 15_000, timeout: 30_000 });
    ok(res, updated);
  } catch (error) { next(error); }
});

/** Deleted employee accounts remain as references for task and audit history. */
adminRouter.delete('/users/:userId', async (req, res, next) => {
  try {
    const { reason } = deletionReason.parse(req.body);
    const userId = req.params.userId;
    if (req.auth!.userId === userId) throw new ApiError(409, 'You cannot delete your own account', 'SELF_DELETE');
    const result = await prisma.$transaction(async (tx) => {
      // Same lock order as the role/status update endpoint.
      await tx.$queryRaw`SELECT id FROM \`Role\` WHERE name = 'ADMIN' FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
      const before = await tx.user.findUnique({ where: { id: userId }, select: { ...safeUserFields, deletedAt: true, employeeAssignments: true, managerAssignments: true } });
      if (!before) throw new ApiError(404, 'User not found', 'USER_NOT_FOUND');
      await requireAdminAuthority(tx,req.auth!.userId,before);
      if (before.deletedAt) return { id: userId, deleted: true };
      if (before.role.name === 'ADMIN' && before.status === 'ACTIVE' && !before.archivedAt) {
        const activeAdmins = await tx.user.count({ where: { role: { name: 'ADMIN' }, status: 'ACTIVE', archivedAt: null } });
        if (activeAdmins <= 1) throw new ApiError(409, 'Cannot delete the last active administrator', 'LAST_ADMIN');
      }
      const now = new Date();
      await tx.user.update({ where: { id: userId }, data: { status: 'INACTIVE', archivedAt: before.archivedAt ?? now, deletedAt: now, shopId: null } });
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now, pushToken:null } });
      await tx.employeeShopAssignment.deleteMany({ where: { userId } });
      await tx.managerShopAssignment.deleteMany({ where: { userId } });
      await audit(req, null, 'USER_DELETED', 'USERS', 'user', userId, before, { status: 'INACTIVE', deletedAt: now.toISOString() }, reason, tx);
      return { id: userId, deleted: true };
    }, { maxWait: 15_000, timeout: 30_000 });
    ok(res, result);
  } catch (error) { next(error); }
});

adminRouter.post('/users/:userId/revoke-sessions', async (req, res, next) => {
  try {
    const input = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${req.params.userId} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: req.params.userId }, select: { id: true, deletedAt: true, email:true, role:{select:{name:true}} } });
      if (!user || user.deletedAt) throw new ApiError(404, 'User not found', 'USER_NOT_FOUND');
      await requireAdminAuthority(tx,req.auth!.userId,user);
      const revoked = await tx.session.updateMany({ where: { userId: user.id, revokedAt: null, mobileAccessHash:{not:null} }, data: { revokedAt: new Date(),pushToken:null } });
      await audit(req, null, 'SESSIONS_REVOKED', 'SECURITY', 'user', user.id, undefined, { count: revoked.count }, input.reason, tx);
      return revoked.count;
    });
    ok(res, { revoked: true, count: result });
  } catch (error) { next(error); }
});

adminRouter.post('/users/:userId/reset-password', async (req, res, next) => {
  try {
    const { password, reason } = z.object({
      password: z.string().min(12).max(128), reason: z.string().trim().min(5).max(500),
    }).strict().parse(req.body);
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${req.params.userId} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: req.params.userId }, select: { id: true, deletedAt: true, email:true, role:{select:{name:true}} } });
      if (!user || user.deletedAt) throw new ApiError(404, 'User not found', 'USER_NOT_FOUND');
      await requireAdminAuthority(tx,req.auth!.userId,user);
      await tx.user.update({ where: { id: user.id }, data: { passwordHash, forcePasswordChange: true, failedLoginAttempts: 0, lockoutEnd: null } });
      await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await audit(req, null, 'ADMIN_PASSWORD_RESET', 'SECURITY', 'user', user.id, undefined, { forcePasswordChange: true }, reason, tx);
    });
    ok(res, { reset: true });
  } catch (error) { next(error); }
});

adminRouter.get('/push-status', async (_req,res,next)=>{
  try{
    const [registered,recent]=await Promise.all([
      prisma.session.count({where:{pushToken:{not:null},revokedAt:null,mobileAccessHash:{not:null},user:{status:'ACTIVE',archivedAt:null}}}),
      prisma.pushDelivery.findMany({select:{kind:true,shopId:true,resourceId:true,status:true,errorCode:true,attempts:true,createdAt:true,updatedAt:true},orderBy:{createdAt:'desc'},take:50})
    ]);
    ok(res,{registered,recent});
  }catch(error){next(error);}
});
adminRouter.get('/permissions', async (_req, res, next) => {
  try {
    const permissions = await prisma.permission.findMany({ orderBy: [{ roleName: 'asc' }, { module: 'asc' }, { action: 'asc' }] });
    ok(res, permissions);
  } catch (error) { next(error); }
});

adminRouter.put('/permissions', async (req, res, next) => {
  try {
    const input = z.object({ roleName: z.enum(['MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_STAFF', 'OUTLET']), module: z.string().trim().toUpperCase().pipe(z.enum(permissionModules)), action: z.enum(permissionActions), allowed: z.boolean(), reason: z.string().trim().min(3).max(500) }).parse(req.body);
    const value = await prisma.$transaction(async (tx) => {
      const before = await tx.permission.findUnique({ where: { roleName_module_action: { roleName: input.roleName, module: input.module, action: input.action } } });
      const updated = await tx.permission.upsert({ where: { roleName_module_action: { roleName: input.roleName, module: input.module, action: input.action } }, create: { roleName: input.roleName, module: input.module, action: input.action, allowed: input.allowed, enforced: true }, update: { allowed: input.allowed, enforced: true } });
      await audit(req, null, 'PERMISSION_UPDATED', 'SECURITY', 'permission', updated.id, before, input, input.reason, tx);
      return updated;
    });
    ok(res, value);
  } catch (error) { next(error); }
});

adminRouter.get('/suppliers', async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const page = Math.max(1, Number(req.query.page || 1));
    const take = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
    const where: any = search ? { OR: [{ name: { contains: search } }, { code: { contains: search } }, { phone: { contains: search } }] } : {};
    const [items, total] = await Promise.all([prisma.supplier.findMany({ where, include: { _count: { select: { purchases: true } } }, orderBy: { name: 'asc' }, skip: (page - 1) * take, take }), prisma.supplier.count({ where })]);
    ok(res, { items, pagination: { page, limit: take, total, pages: Math.ceil(total / take) } });
  } catch (error) { next(error); }
});

const supplierSchema = z.object({ code: z.string().trim().min(2).max(30), name: z.string().trim().min(2).max(160), contactName: z.string().trim().max(100).optional(), email: z.string().email().optional().or(z.literal('')), phone: z.string().trim().max(30).optional(), address: z.string().trim().max(300).optional(), reason: z.string().trim().max(500).optional() });
adminRouter.post('/suppliers', async (req, res, next) => {
  try {
    const input = supplierSchema.parse(req.body);
    const supplier = await prisma.$transaction(async (tx) => {
      const value = await tx.supplier.create({ data: { code: input.code, name: input.name, contactName: input.contactName, email: input.email || null, phone: input.phone, address: input.address } });
      await audit(req, null, 'SUPPLIER_CREATED', 'PROCUREMENT', 'supplier', value.id, undefined, input, input.reason, tx);
      return value;
    });
    ok(res, supplier, 201);
  } catch (error) { next(error); }
});

adminRouter.patch('/suppliers/:supplierId', async (req, res, next) => {
  try {
    const input = supplierSchema.partial().parse(req.body);
    const before = await prisma.supplier.findUnique({ where: { id: req.params.supplierId } });
    if (!before) throw new ApiError(404, 'Supplier not found', 'SUPPLIER_NOT_FOUND');
    const updated = await prisma.$transaction(async (tx) => {
      const value = await tx.supplier.update({ where: { id: before.id }, data: { ...(input.code ? { code: input.code } : {}), ...(input.name ? { name: input.name } : {}), ...(input.contactName !== undefined ? { contactName: input.contactName } : {}), ...(input.email !== undefined ? { email: input.email || null } : {}), ...(input.phone !== undefined ? { phone: input.phone } : {}), ...(input.address !== undefined ? { address: input.address } : {}) } });
      await audit(req, null, 'SUPPLIER_UPDATED', 'PROCUREMENT', 'supplier', before.id, before, input, input.reason, tx);
      return value;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

adminRouter.post('/suppliers/:supplierId/archive', async (req, res, next) => {
  try {
    const input = z.object({ active: z.boolean(), reason: z.string().trim().min(3).max(500) }).parse(req.body);
    const before = await prisma.supplier.findUnique({ where: { id: req.params.supplierId } });
    if (!before) throw new ApiError(404, 'Supplier not found', 'SUPPLIER_NOT_FOUND');
    const updated = await prisma.$transaction(async (tx) => {
      const supplier = await tx.supplier.update({ where: { id: before.id }, data: { active: input.active, archivedAt: input.active ? null : new Date() } });
      await audit(req, null, input.active ? 'SUPPLIER_RESTORED' : 'SUPPLIER_ARCHIVED', 'PROCUREMENT', 'supplier', before.id, before, input, input.reason, tx);
      return supplier;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

const purchaseSchema = z.object({ shopId: z.string().min(1), supplierId: z.string().min(1), purchaseDate: z.coerce.date(), discount: money.default('0'), tax: money.default('0'), transportCost: money.default('0'), paymentStatus: z.enum(['UNPAID', 'PARTIAL', 'PAID']).default('UNPAID'), paymentMethod: z.string().max(40).optional(), supplierInvoice: z.string().trim().max(100).optional(), notes: z.string().max(1000).optional(), items: z.array(z.object({ inventoryItemId: z.string().optional(), name: z.string().trim().min(1).max(160), quantity: stockQuantity, unit: z.string().trim().min(1).max(20), unitPrice: money })).min(1).max(500) });
adminRouter.post('/purchases', async (req, res, next) => {
  try {
    const input = purchaseSchema.parse(req.body);
    const key = requestKey(req.headers['idempotency-key']);
    const requestFingerprint = fingerprint(input);
    if (input.paymentStatus === 'PARTIAL') throw new ApiError(400, 'Record partial payments after purchase approval', 'PURCHASE_PARTIAL_NEEDS_SETTLEMENT');
    if (!await prisma.shop.findUnique({ where: { id: input.shopId } })) throw new ApiError(404, 'Branch not found', 'BRANCH_NOT_FOUND');
    const createResult = async () => prisma.$transaction(async (tx) => {
      const existing = await tx.purchase.findUnique({ where: { requestKey: key }, include: { items: true } });
      if (existing) {
        if (existing.purchasedById !== req.auth!.userId || existing.requestFingerprint !== requestFingerprint) throw new ApiError(409, 'This purchase idempotency key was already used for another request', 'IDEMPOTENCY_CONFLICT');
        return { purchase: existing, created: false };
      }
      await tx.$queryRaw`SELECT id FROM Supplier WHERE id = ${input.supplierId} FOR UPDATE`;
      if (!await tx.supplier.count({ where: { id: input.supplierId, active: true } })) throw new ApiError(404, 'Active supplier not found', 'SUPPLIER_NOT_FOUND');
      if (input.supplierInvoice && await tx.purchase.count({ where: { shopId: input.shopId, supplierId: input.supplierId, supplierInvoice: input.supplierInvoice, status: { notIn: ['REJECTED', 'CANCELLED'] } } })) {
        throw new ApiError(409, 'This supplier invoice is already recorded for the branch', 'DUPLICATE_SUPPLIER_INVOICE');
      }
      const lines = input.items.map((item) => ({ ...item, lineTotal: new Prisma.Decimal(item.quantity).times(item.unitPrice).toDecimalPlaces(2).toFixed(2) }));
      for (const item of lines) {
        if (!item.inventoryItemId) continue;
        const ingredient = await tx.inventoryItem.findFirst({ where: { id: item.inventoryItemId, shopId: input.shopId }, select: { unit: true } });
        if (!ingredient) throw new ApiError(400, 'The purchase item must use inventory in the same branch', 'PURCHASE_ITEM_INVALID');
        convertQuantity(new Prisma.Decimal(item.quantity), item.unit, ingredient.unit);
      }
      const subtotal = lines.reduce((sum, item) => sum.plus(item.lineTotal), new Prisma.Decimal(0));
      const total = subtotal.minus(input.discount).plus(input.tax).plus(input.transportCost);
      if (new Prisma.Decimal(input.discount).gt(subtotal) || subtotal.gte('10000000000') || total.gte('10000000000')) throw new ApiError(400, 'Purchase figures are outside the supported range', 'INVALID_PURCHASE_TOTAL');
      const purchase = await tx.purchase.create({ data: { ...input, purchaseNumber: `PUR-${randomUUID().toUpperCase()}`, subtotal, total, status: 'PENDING', purchasedById: req.auth!.userId, requestKey: key, requestFingerprint, items: { create: lines } }, include: { items: true } });
      await audit(req, input.shopId, 'PURCHASE_CREATED', 'PROCUREMENT', 'purchase', purchase.id, undefined, { purchaseNumber: purchase.purchaseNumber, total: purchase.total.toString() }, undefined, tx);
      return { purchase, created: true };
    });
    try {
      const result = await createResult();
      ok(res, publicPurchase(result.purchase), result.created ? 201 : 200);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await prisma.purchase.findUnique({ where: { requestKey: key }, include: { items: true } });
        if (existing) {
          if (existing.purchasedById !== req.auth!.userId || existing.requestFingerprint !== requestFingerprint) throw new ApiError(409, 'This purchase idempotency key was already used for another request', 'IDEMPOTENCY_CONFLICT');
          return ok(res, publicPurchase(existing), 200);
        }
      }
      throw error;
    }
  } catch (error) { next(error); }
});

adminRouter.post('/purchases/:purchaseId/approve', async (req, res, next) => {
  try {
    const input = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
    const purchase = await prisma.purchase.findUnique({ where: { id: req.params.purchaseId }, include: { items: true } });
    if (!purchase) throw new ApiError(404, 'Purchase not found', 'PURCHASE_NOT_FOUND');
    if (purchase.status !== 'PENDING') throw new ApiError(409, 'Purchase is not pending', 'PURCHASE_STATE');
    const approved = await prisma.$transaction(async (tx) => {
      const claimed = await tx.purchase.updateMany({ where: { id: purchase.id, status: 'PENDING' }, data: { status: 'APPROVED', approvedById: req.auth!.userId } });
      if (!claimed.count) throw new ApiError(409, 'Purchase is not pending', 'PURCHASE_STATE');
      const value = await tx.purchase.findUniqueOrThrow({ where: { id: purchase.id } });
      await receivePurchase(tx, { ...value, items: purchase.items }, req.auth!.userId);
      await audit(req, purchase.shopId, 'PURCHASE_APPROVED', 'PROCUREMENT', 'purchase', purchase.id, purchase, { status: 'APPROVED' }, input.reason, tx);
      return value;
    });
    ok(res, publicPurchase(approved));
  } catch (error) { next(error); }
});

adminRouter.post('/purchases/:purchaseId/reject', async (req, res, next) => {
  try {
    const input = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
    const purchase = await prisma.purchase.findUnique({ where: { id: req.params.purchaseId } });
    if (!purchase) throw new ApiError(404, 'Purchase not found', 'PURCHASE_NOT_FOUND');
    if (purchase.status !== 'PENDING') throw new ApiError(409, 'Purchase is not pending', 'PURCHASE_STATE');
    const updated = await prisma.$transaction(async (tx) => {
      const changed = await tx.purchase.updateMany({ where: { id: purchase.id, status: 'PENDING' }, data: { status: 'REJECTED', approvedById: req.auth!.userId } });
      if (!changed.count) throw new ApiError(409, 'Purchase is not pending', 'PURCHASE_STATE');
      await audit(req, purchase.shopId, 'PURCHASE_REJECTED', 'PROCUREMENT', 'purchase', purchase.id, purchase, { status: 'REJECTED' }, input.reason, tx);
      return tx.purchase.findUniqueOrThrow({ where: { id: purchase.id } });
    });
    ok(res, publicPurchase(updated));
  } catch (error) { next(error); }
});

const expenseSchema = z.object({ shopId: z.string().optional(), category: z.string().trim().min(2).max(80), amount: money, expenseDate: z.coerce.date(), paymentStatus: z.enum(['UNPAID', 'PARTIAL', 'PAID']).default('UNPAID'), paymentMethod: z.string().max(40).optional(), recurring: z.boolean().default(false), vendorName: z.string().trim().max(160).optional(), notes: z.string().trim().max(1000).optional(), reason: z.string().trim().max(500).optional() });
adminRouter.post('/expenses', async (req, res, next) => {
  try {
    const input = expenseSchema.parse(req.body);
    if (input.shopId && !await prisma.shop.findUnique({ where: { id: input.shopId } })) throw new ApiError(404, 'Branch not found', 'BRANCH_NOT_FOUND');
    const expense = await prisma.$transaction(async (tx) => {
      const value = await tx.expense.create({ data: { expenseNumber: `EXP-${randomUUID().toUpperCase()}`, shopId: input.shopId, category: input.category, amount: input.amount, expenseDate: input.expenseDate, paymentStatus: input.paymentStatus, paymentMethod: input.paymentMethod, recurring: input.recurring, vendorName: input.vendorName, notes: input.notes, createdById: req.auth!.userId } });
      await audit(req, input.shopId || null, 'EXPENSE_CREATED', 'FINANCE', 'expense', value.id, undefined, input, input.reason, tx);
      return value;
    });
    ok(res, expense, 201);
  } catch (error) { next(error); }
});

adminRouter.post('/expenses/:expenseId/approve', async (req, res, next) => {
  try {
    const input = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
    const expense = await prisma.expense.findUnique({ where: { id: req.params.expenseId } });
    if (!expense) throw new ApiError(404, 'Expense not found', 'EXPENSE_NOT_FOUND');
    if (expense.status !== 'PENDING') throw new ApiError(409, 'Expense is not pending', 'EXPENSE_STATE');
    const updated = await prisma.$transaction(async (tx) => {
      const changed = await tx.expense.updateMany({ where: { id: expense.id, status: 'PENDING' }, data: { status: 'APPROVED', approvedById: req.auth!.userId } });
      if (!changed.count) throw new ApiError(409, 'Expense state changed', 'EXPENSE_STATE');
      const value = await tx.expense.findUniqueOrThrow({ where: { id: expense.id } });
      await journal(tx, { shopId: expense.shopId, date: expense.expenseDate, kind: 'EXPENSE', sourceId: expense.id, actorId: req.auth!.userId }, [
        { account: accounts.expenses, debit: expense.amount },
        { account: expense.paymentStatus === 'PAID' ? accounts.cash : accounts.expensePayable, credit: expense.amount },
      ]);
      await audit(req, expense.shopId, 'EXPENSE_APPROVED', 'FINANCE', 'expense', expense.id, expense, { status: 'APPROVED' }, input.reason, tx);
      return value;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

adminRouter.get('/expenses', async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const take = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : undefined;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const start = typeof req.query.start === 'string' ? new Date(req.query.start) : undefined;
    const end = typeof req.query.end === 'string' ? new Date(req.query.end) : undefined;
    if ((start && !Number.isFinite(start.getTime())) || (end && !Number.isFinite(end.getTime())) || (start && end && start > end)) throw new ApiError(400, 'Enter a valid expense date range', 'INVALID_DATE_RANGE');
    const where: any = { ...(branchId ? { shopId: branchId } : {}), ...(category ? { category } : {}), ...((start || end) ? { expenseDate: { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) } } : {}) };
    const [items, total] = await Promise.all([prisma.expense.findMany({ where, orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * take, take }), prisma.expense.count({ where })]);
    ok(res, { items, pagination: { page, limit: take, total, pages: Math.ceil(total / take) } });
  } catch (error) { next(error); }
});

adminRouter.get('/purchases', async (req, res, next) => {
  try {
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const page = Math.max(1, Number(req.query.page || 1));
    const take = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
    const where: any = { ...(branchId ? { shopId: branchId } : {}), ...(status ? { status } : {}) };
    const [items, total] = await Promise.all([prisma.purchase.findMany({ where, include: { supplier: true, items: true, settlements: { select: { id: true, amount: true, recordedAt: true, method: true } } }, orderBy: [{ purchaseDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * take, take }), prisma.purchase.count({ where })]);
    ok(res, { items: items.map(publicPurchase), pagination: { page, limit: take, total, pages: Math.ceil(total / take) } });
  } catch (error) { next(error); }
});

adminRouter.post('/payroll', async (req, res, next) => {
  try {
    const input = z.object({ shopId: z.string().min(1), userId: z.string().min(1), periodStart: z.coerce.date(), periodEnd: z.coerce.date(), baseSalary: money, overtime: money.default('0'), allowance: money.default('0'), bonus: money.default('0'), deduction: money.default('0') }).parse(req.body);
    const netPay = new Prisma.Decimal(input.baseSalary).plus(input.overtime).plus(input.allowance).plus(input.bonus).minus(input.deduction);
    if (netPay.lt(0) || netPay.gte('10000000000') || input.periodEnd < input.periodStart) throw new ApiError(400, 'Net pay cannot be negative', 'INVALID_PAYROLL');
    const payroll = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${input.userId} FOR UPDATE`;
      const employee = await tx.user.findFirst({ where: { id: input.userId, OR: [
        { role: { name: 'MANAGER' }, managerAssignments: { some: { shopId: input.shopId } } },
        { role: { name: { in: ['CASHIER', 'WAITER', 'KITCHEN_STAFF', 'OUTLET'] } }, employeeAssignments: { some: { shopId: input.shopId } } },
      ] }, select: { id: true } });
      if (!employee) throw new ApiError(400, 'Employee is not assigned to this branch', 'PAYROLL_BRANCH_INVALID');
      if (await tx.payroll.count({ where: { shopId: input.shopId, userId: input.userId, periodStart: { lte: input.periodEnd }, periodEnd: { gte: input.periodStart } } })) {
        throw new ApiError(409, 'A payroll record already covers part of this period', 'PAYROLL_PERIOD_OVERLAP');
      }
      const value = await tx.payroll.create({ data: { shopId: input.shopId, userId: input.userId, periodStart: input.periodStart, periodEnd: input.periodEnd, baseSalary: input.baseSalary, overtime: input.overtime, allowance: input.allowance, bonus: input.bonus, deduction: input.deduction, netPay: netPay.toFixed(2) } });
      await audit(req, input.shopId, 'PAYROLL_CREATED', 'PAYROLL', 'payroll', value.id, undefined, input, undefined, tx);
      return value;
    });
    ok(res, payroll, 201);
  } catch (error) { next(error); }
});

adminRouter.post('/payroll/:payrollId/approve', async (req, res, next) => {
  try {
    const input = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
    const before = await prisma.payroll.findUnique({ where: { id: req.params.payrollId } });
    if (!before) throw new ApiError(404, 'Payroll record not found', 'PAYROLL_NOT_FOUND');
    if (before.status !== 'DRAFT') throw new ApiError(409, 'Payroll is not draft', 'PAYROLL_STATE');
    const updated = await prisma.$transaction(async (tx) => {
      const changed = await tx.payroll.updateMany({ where: { id: before.id, status: 'DRAFT' }, data: { status: 'APPROVED', approvedById: req.auth!.userId } });
      if (!changed.count) throw new ApiError(409, 'Payroll state changed', 'PAYROLL_STATE');
      const value = await tx.payroll.findUniqueOrThrow({ where: { id: before.id } });
      await journal(tx, { shopId: before.shopId, date: before.periodEnd, kind: 'PAYROLL_ACCRUAL', sourceId: before.id, actorId: req.auth!.userId }, [
        { account: accounts.payroll, debit: before.netPay }, { account: accounts.payrollPayable, credit: before.netPay },
      ]);
      await audit(req, before.shopId, 'PAYROLL_APPROVED', 'PAYROLL', 'payroll', before.id, before, { status: 'APPROVED' }, input.reason, tx);
      return value;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

adminRouter.post('/payroll/:payrollId/pay', async (req, res, next) => {
  try {
    const input = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
    const before = await prisma.payroll.findUnique({ where: { id: req.params.payrollId } });
    if (!before) throw new ApiError(404, 'Payroll record not found', 'PAYROLL_NOT_FOUND');
    if (before.status !== 'APPROVED') throw new ApiError(409, 'Payroll must be approved before payment', 'PAYROLL_STATE');
    const paid = await prisma.$transaction(async (tx) => {
      const changed = await tx.payroll.updateMany({ where: { id: before.id, status: 'APPROVED' }, data: { status: 'PAID', paidAt: new Date() } });
      if (!changed.count) throw new ApiError(409, 'Payroll state changed', 'PAYROLL_STATE');
      const value = await tx.payroll.findUniqueOrThrow({ where: { id: before.id } });
      const accrued = await tx.accountingJournal.count({ where: { kind: 'PAYROLL_ACCRUAL', sourceId: before.id } });
      await journal(tx, { shopId: before.shopId, date: value.paidAt!, kind: 'PAYROLL_PAYMENT', sourceId: before.id, actorId: req.auth!.userId }, [
        { account: accrued ? accounts.payrollPayable : accounts.payroll, debit: before.netPay }, { account: accounts.cash, credit: before.netPay },
      ]);
      await audit(req, before.shopId, 'PAYROLL_PAID', 'PAYROLL', 'payroll', before.id, before, { status: 'PAID' }, input.reason, tx);
      return value;
    });
    ok(res, paid);
  } catch (error) { next(error); }
});

adminRouter.get('/payroll', async (req, res, next) => {
  try {
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const where = { ...(branchId ? { shopId: branchId } : {}), ...(status ? { status } : {}) };
    const [items, total] = await Promise.all([prisma.payroll.findMany({ where, orderBy: { periodStart: 'desc' }, take: 100 }), prisma.payroll.count({ where })]);
    const [users, shops] = await Promise.all([
      prisma.user.findMany({ where: { id: { in: [...new Set(items.map((item) => item.userId))] } }, select: { id: true, fullName: true } }),
      prisma.shop.findMany({ where: { id: { in: [...new Set(items.map((item) => item.shopId))] } }, select: { id: true, name: true } }),
    ]);
    const userById = new Map(users.map((item) => [item.id, item]));
    const shopById = new Map(shops.map((item) => [item.id, item]));
    ok(res, { items: items.map((item) => ({ ...item, user: userById.get(item.userId) ?? null, shop: shopById.get(item.shopId) ?? null })), total });
  } catch (error) { next(error); }
});

adminRouter.get('/search', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) ok(res, { users: [], branches: [], orders: [], suppliers: [], purchases: [], expenses: [] });
    else {
      const [users, branches, orders, suppliers, purchases, expenses] = await Promise.all([
        prisma.user.findMany({ where: { OR: [{ fullName: { contains: q } }, { email: { contains: q } }] }, select: safeUserFields, take: 10 }),
        prisma.shop.findMany({ where: { OR: [{ name: { contains: q } }, { code: { contains: q } }] }, take: 10 }),
        prisma.order.findMany({ where: { orderNumber: { contains: q } }, take: 10 }),
        prisma.supplier.findMany({ where: { OR: [{ name: { contains: q } }, { code: { contains: q } }] }, take: 10 }),
        prisma.purchase.findMany({ where: { purchaseNumber: { contains: q } }, take: 10 }),
        prisma.expense.findMany({ where: { OR: [{ expenseNumber: { contains: q } }, { category: { contains: q } }] }, take: 10 }),
      ]);
      ok(res, { users, branches, orders, suppliers, purchases, expenses });
    }
  } catch (error) { next(error); }
});

adminRouter.get('/system-health', async (_req, res, next) => {
  try {
    const databaseCheckStarted = performance.now();
    await prisma.$queryRaw`SELECT 1`;
    const databaseLatencyMs = Math.round(performance.now() - databaseCheckStarted);
    const [activeSessions, pendingPrintJobs, failedPrintJobs, pendingOutbox, stalledOutboxEvents, oldestPendingEvent, auditEvents] = await Promise.all([
      prisma.session.count({ where: { revokedAt: null, mobileAccessHash: {not:null} } }),
      prisma.printJob.count({ where: { status: 'PENDING' } }),
      prisma.printJob.count({ where: { status: 'FAILED' } }),
      prisma.outboxEvent.count({ where: { processedAt: null, attempts: { lt: 10 } } }),
      prisma.outboxEvent.count({ where: { processedAt: null, attempts: { gte: 10 } } }),
      prisma.outboxEvent.findFirst({ where: { processedAt: null, attempts: { lt: 10 } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
      prisma.auditLog.count({ where: { createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } } }),
    ]);
    ok(res, { backend: 'healthy', database: 'ready', databaseLatencyMs, activeSessions, pendingPrintJobs, failedPrintJobs,
      pendingOutboxEvents: pendingOutbox, stalledOutboxEvents, oldestPendingEvent: oldestPendingEvent?.createdAt ?? null,
      workers: processWorkerHealth(), auditEvents24h: auditEvents, uptimeSeconds: Math.round(process.uptime()), timestamp: new Date().toISOString() });
  } catch (error) { next(error); }
});

adminRouter.get('/settings', async (_req, res, next) => {
  try {
    const rows = await prisma.systemSetting.findMany({ orderBy: { key: 'asc' } });
    ok(res, rows.filter(({ key }) => !isSecretField(key)).map((setting) => ({ ...setting, value: setting.value === null ? null : sanitizeAuditValue(setting.value) })));
  } catch (error) { next(error); }
});

adminRouter.put('/settings/:key', async (req, res, next) => {
  try {
    const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,79}$/).parse(req.params.key);
    const input = z.object({ value: z.json(), reason: z.string().trim().min(3).max(500) }).strict().parse(req.body);
    const sanitized = sanitizeAuditValue(input.value);
    if (isSecretField(key) || (input.value !== null && JSON.stringify(sanitized) !== JSON.stringify(input.value))) {
      throw new ApiError(400, 'Authentication secrets must be configured outside business settings', 'SETTING_SECRET');
    }
    const setting = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM SystemSetting WHERE \`key\` = ${key} FOR UPDATE`;
      const before = await tx.systemSetting.findUnique({ where: { key } });
      const data = { value: sanitized!, updatedById: req.auth!.userId };
      const value = await tx.systemSetting.upsert({ where: { key }, create: { key, ...data }, update: data });
      await audit(req, null, 'SYSTEM_SETTING_UPDATED', 'ADMINISTRATION', 'system_setting', key, before?.value, value.value, input.reason, tx);
      return value;
    });
    ok(res, setting);
  } catch (error) { next(error); }
});

const correctionReason = z.string().trim().min(10).max(1000);
const correctionSchema = z.discriminatedUnion('resourceType', [
  z.object({ resourceType: z.literal('shop'), resourceId: z.string().min(1), reason: correctionReason,
    proposed: z.object({ name: z.string().trim().min(2).max(120).optional(), address: z.string().max(191).nullable().optional(), phone: z.string().max(30).nullable().optional() }).strict() }),
  z.object({ resourceType: z.literal('menu_item'), resourceId: z.string().min(1), shopId: z.string().min(1), reason: correctionReason,
    proposed: z.object({ name: z.string().trim().min(2).max(120).optional(), description: z.string().max(191).nullable().optional(), soldOut: z.boolean().optional() }).strict() }),
]);

adminRouter.post('/corrections', async (req, res, next) => {
  try {
    const input = correctionSchema.parse(req.body);
    if (!Object.keys(input.proposed).length) throw new ApiError(400, 'Choose at least one correction', 'CORRECTION_EMPTY');
    const result = await prisma.$transaction(async (tx) => {
      if (input.resourceType === 'shop') {
        await tx.$queryRaw`SELECT id FROM Shop WHERE id = ${input.resourceId} FOR UPDATE`;
        const before = await tx.shop.findUnique({ where: { id: input.resourceId } });
        if (!before) throw new ApiError(404, 'Branch not found', 'BRANCH_NOT_FOUND');
        const updated = await tx.shop.update({ where: { id: before.id }, data: input.proposed });
        await audit(req, before.id, 'ADMINISTRATIVE_CORRECTION', 'ADMINISTRATION', 'shop', before.id, before, updated, input.reason, tx);
        await tx.outboxEvent.create({ data: { type: 'shop.updated', payload: { shopId: before.id } } });
        return updated;
      }
      await tx.$queryRaw`SELECT id FROM MenuItem WHERE id = ${input.resourceId} FOR UPDATE`;
      const before = await tx.menuItem.findFirst({ where: { id: input.resourceId, category: { shopId: input.shopId } } });
      if (!before) throw new ApiError(404, 'Menu item not found', 'MENU_ITEM_NOT_FOUND');
      const updated = await tx.menuItem.update({ where: { id: before.id }, data: input.proposed });
      await audit(req, input.shopId, 'ADMINISTRATIVE_CORRECTION', 'ADMINISTRATION', 'menu_item', before.id, before, updated, input.reason, tx);
      await tx.outboxEvent.create({ data: { type: 'menu.updated', payload: { shopId: input.shopId } } });
      return updated;
    });
    ok(res, result);
  } catch (error) { next(error); }
});
