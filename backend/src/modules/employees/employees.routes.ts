import { OWNER_EMAIL } from '../../utils/adminAuthority.js';
import { routeParams } from '../../utils/routeParams.js';
import { Router } from 'express';
import argon2 from 'argon2';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { requireAuth, requireRole, requireShop } from '../../middleware/auth.js';
import { ApiError, ok } from '../../utils/api.js';
import { randomUUID } from 'node:crypto';
import { safeUserFields, assignedShopIds, validateUserShops, replaceUserShops } from '../../utils/user.js';
import { publicAuditEntry } from '../../utils/audit.js';
import { attendanceCorrectionSchema, attendanceSelection, attendanceTransaction, earliestPunch, lockScheduledShift, punchSchema, punchShift, recordAttendance, shiftRange } from './shiftAttendance.js';

export const employeesRouter = Router();

employeesRouter.get('/:shopId/my-shifts', requireAuth, requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    const now = new Date();
    const { start, end } = shiftRange(req.query, now, true);
    const shifts = await prisma.shift.findMany({
      where: { shopId, userId: req.auth!.userId, OR: [
        { startsAt: { lt: end }, endsAt: { gt: start } },
        { attendance: { is: { checkedInAt: { not: null }, checkedOutAt: null } } },
      ] },
      include: { attendance: attendanceSelection }, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }], take: 200,
    });
    ok(res, shifts.map((shift) => ({ ...shift, checkInOpensAt: earliestPunch(shift.startsAt) })));
  } catch (error) { next(error); }
});

employeesRouter.patch('/:shopId/my-shifts/:shiftId/attendance', requireAuth, requireShop, async (req, res, next) => {
  try {
    const { shopId, shiftId } = routeParams(req);
    const { action } = punchSchema.parse(req.body);
    const attendance = await prisma.$transaction(async (tx) => {
      const shift = await lockScheduledShift(tx, shopId, shiftId, req.auth!.userId);
      const membership = { shopId, userId: shift.userId, user: { status: 'ACTIVE' as const, archivedAt: null, role: { name: req.auth!.role } }, shop: { active: true, archivedAt: null } };
      const stillAssigned = req.auth!.role === 'MANAGER'
        ? await tx.managerShopAssignment.count({ where: membership })
        : await tx.employeeShopAssignment.count({ where: membership });
      if (!stillAssigned) throw new ApiError(403, 'You are no longer assigned to this branch', 'SHOP_FORBIDDEN');
      return punchShift(tx, req, shift, action);
    }, attendanceTransaction);
    ok(res, attendance);
  } catch (error) { next(error); }
});

employeesRouter.use(requireAuth, requireRole('MANAGER'));

const employeeSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email: z.email().transform((value) => value.toLowerCase()),
  phone: z.string().trim().max(20).optional(),
  role: z.enum(['MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_STAFF', 'OUTLET']),
  shopIds: z.array(z.string().min(1)).min(1).max(20),
  password: z.string().min(12).max(128).optional(),
});

employeesRouter.get('/:shopId', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const role = typeof req.query.role === 'string' ? req.query.role : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const page = Math.max(1, Number(req.query.page || 1));
    const take = Math.min(50, Math.max(1, Number(req.query.limit || 20)));
    const where: any = {
      ...(search ? { AND: [{ OR: [{ fullName: { contains: search } }, { email: { contains: search } }] }] } : {}),
      ...(role ? { role: { name: role } } : {}),
      ...(status ? { status } : {}),
      OR: [{ employeeAssignments: { some: { shopId: params.shopId } } }, { managerAssignments: { some: { shopId: params.shopId } } }],
    };
    const [items, total] = await Promise.all([
      prisma.user.findMany({ where, select: { ...safeUserFields, profile: true, employeeAssignments: { include: { shop: true } }, managerAssignments: { include: { shop: true } } }, orderBy: { fullName: 'asc' }, skip: (page - 1) * take, take }),
      prisma.user.count({ where }),
    ]);
    ok(res, { items, pagination: { page, limit: take, total, pages: Math.ceil(total / take) } });
  } catch (error) { next(error); }
});

employeesRouter.post('/:shopId', requireRole('ADMIN'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = employeeSchema.parse(req.body);
    if(input.email===OWNER_EMAIL) throw new ApiError(403,'The Super Admin identity is reserved','OWNER_PROTECTED');
    if (req.auth!.role !== 'ADMIN' && input.role === 'MANAGER') throw new ApiError(403, 'Only administrators can create managers', 'FORBIDDEN_ROLE');
    const unauthorizedShop = req.auth!.role === 'ADMIN' ? [] : await prisma.managerShopAssignment.findMany({ where: { userId: req.auth!.userId, shopId: { in: input.shopIds } }, select: { shopId: true } });
    if (req.auth!.role !== 'ADMIN' && unauthorizedShop.length !== new Set(input.shopIds).size) throw new ApiError(403, 'Cannot assign employees to an unauthorized shop', 'SHOP_FORBIDDEN');
    if (input.role !== 'MANAGER' && input.shopIds.length !== 1) throw new ApiError(400, 'Non-manager employees must belong to exactly one shop', 'INVALID_SHOP_ASSIGNMENT');
    const existing = await prisma.user.findUnique({ where: { email: input.email } });
    if (existing) throw new ApiError(409, 'Email is already registered', 'EMAIL_EXISTS');
    const role = await prisma.role.findUnique({ where: { name: input.role } });
    if (!role) throw new ApiError(400, 'Invalid employee role', 'INVALID_ROLE');

    const user = await prisma.$transaction(async (tx) => {
      await validateUserShops(tx, input.role, input.shopIds);
      const created = await tx.user.create({ data: { fullName: input.fullName, email: input.email, phone: input.phone, passwordHash: await argon2.hash(input.password || 'Change-Me-Now-' + randomUUID().slice(0, 12), { type: argon2.argon2id }), roleId: role.id, forcePasswordChange: true, profile: { create: {} } } });
      if (input.role === 'MANAGER') await tx.managerShopAssignment.createMany({ data: input.shopIds.map((shopId) => ({ userId: created.id, shopId })) });
      else await tx.employeeShopAssignment.create({ data: { userId: created.id, shopId: input.shopIds[0] } });
      await tx.auditLog.create({ data: { shopId: params.shopId, actorId: req.auth!.userId, action: 'EMPLOYEE_CREATED', resourceType: 'user', resourceId: created.id, requestId: String(req.headers['x-request-id']), afterJson: { email: created.email, role: input.role, shopIds: input.shopIds } } });
      return created;
    });
    ok(res, { id: user.id, email: user.email, fullName: user.fullName }, 201);
  } catch (error) { next(error); }
});

const updateSchema = z.object({ fullName: z.string().trim().min(2).max(100).optional(), phone: z.string().trim().max(20).optional(), role: z.enum(['MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_STAFF', 'OUTLET']).optional(), status: z.enum(['ACTIVE', 'INACTIVE', 'LOCKED']).optional(), shopIds: z.array(z.string()).optional() });

employeesRouter.patch('/:shopId/:userId', requireRole('ADMIN'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = updateSchema.parse(req.body);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${params.userId} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: params.userId }, select: { ...safeUserFields, employeeAssignments: true, managerAssignments: true } });
      if (!user) throw new ApiError(404, 'Employee not found', 'EMPLOYEE_NOT_FOUND');
      const existingShops = assignedShopIds(user);
      if (user.email.toLowerCase()===OWNER_EMAIL || user.role.name === 'ADMIN' || !existingShops.includes(params.shopId)
        || (req.auth!.role !== 'ADMIN' && (user.role.name === 'MANAGER' || input.role === 'MANAGER'))) {
        throw new ApiError(403, 'Employee is outside your management scope', 'EMPLOYEE_SHOP_FORBIDDEN');
      }
      const role = input.role ?? user.role.name;
      const roleChanged = role !== user.role.name;
      if (input.shopIds || roleChanged) {
        const shopIds = input.shopIds ?? existingShops;
        await validateUserShops(tx, role, shopIds);
        if (req.auth!.role !== 'ADMIN' && await tx.managerShopAssignment.count({ where: { userId: req.auth!.userId, shopId: { in: shopIds }, shop: { active: true, archivedAt: null } } }) !== shopIds.length) {
          throw new ApiError(403, 'Cannot assign unauthorized shops', 'SHOP_FORBIDDEN');
        }
        await replaceUserShops(tx, user.id, role, shopIds);
      }
      const value = await tx.user.update({ where: { id: user.id }, data: { fullName: input.fullName, phone: input.phone, status: input.status, role: roleChanged ? { connect: { name: role } } : undefined }, select: safeUserFields });
      if (input.status !== undefined && input.status !== 'ACTIVE') await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { shopId: params.shopId, actorId: req.auth!.userId, action: 'EMPLOYEE_UPDATED', resourceType: 'user', resourceId: user.id, requestId: String(req.headers['x-request-id']), beforeJson: { role: user.role.name, status: user.status, fullName: user.fullName }, afterJson: input } });
      return value;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

employeesRouter.post('/:shopId/:userId/reset-password', requireRole('ADMIN'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = z.object({ password: z.string().min(12).max(128) }).parse(req.body);
    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${params.userId} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: params.userId }, select: { ...safeUserFields, employeeAssignments: true, managerAssignments: true } });
      if (!user) throw new ApiError(404, 'Employee not found', 'EMPLOYEE_NOT_FOUND');
      if (user.email.toLowerCase()===OWNER_EMAIL || !assignedShopIds(user).includes(params.shopId) || user.role.name === 'ADMIN' || (user.role.name === 'MANAGER' && req.auth!.role !== 'ADMIN')) {
        throw new ApiError(403, 'Employee is outside your management scope', 'EMPLOYEE_SHOP_FORBIDDEN');
      }
      await tx.user.update({ where: { id: user.id }, data: { passwordHash, forcePasswordChange: true } });
      await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { shopId: params.shopId, actorId: req.auth!.userId, action: 'EMPLOYEE_PASSWORD_RESET', resourceType: 'user', resourceId: user.id, requestId: String(req.headers['x-request-id']) } });
    });
    ok(res, { reset: true });
  } catch (error) { next(error); }
});

employeesRouter.get('/:shopId/:userId/activity', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    if (req.query.summary === 'true') {
      const [tasks, shifts] = await Promise.all([
        prisma.taskAssignmentMember.findMany({
          where: { userId: params.userId, assignment: { shopId: params.shopId } },
          select: { id: true, userId: true, status: true, assignment: { select: { id: true, title: true, status: true, scheduledStart: true, scheduledEnd: true, operationalType: true } } },
          orderBy: [{ assignment: { scheduledStart: 'desc' } }, { id: 'desc' }], take: 100,
        }),
        prisma.shift.findMany({ where: { userId: params.userId, shopId: params.shopId }, select: { id: true, name: true, startsAt: true, endsAt: true }, orderBy: { startsAt: 'desc' }, take: 100 }),
      ]);
      ok(res, { audit: [], tasks, shifts });
      return;
    }
    const [audit, tasks, shifts] = await Promise.all([
      prisma.auditLog.findMany({ where: { actorId: params.userId, shopId: params.shopId }, orderBy: { createdAt: 'desc' }, take: 100 }),
      prisma.taskAssignmentMember.findMany({ where: { userId: params.userId, assignment: { shopId: params.shopId } }, include: { assignment: true }, orderBy: { id: 'desc' }, take: 100 }),
      prisma.shift.findMany({ where: { userId: params.userId, shopId: params.shopId }, orderBy: { startsAt: 'desc' }, take: 100 }),
    ]);
    ok(res, { audit: audit.map(publicAuditEntry), tasks, shifts });
  } catch (error) { next(error); }
});

const shiftSchema = z.object({ userId: z.string().min(1), name: z.string().trim().min(2).max(80), startsAt: z.coerce.date(), endsAt: z.coerce.date() }).refine((value) => value.endsAt > value.startsAt, { message: 'endsAt must be after startsAt' });

employeesRouter.get('/:shopId/shifts', requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    const { start, end } = shiftRange(req.query, new Date(), false);
    ok(res, await prisma.shift.findMany({ where: { shopId, startsAt: { lt: end }, endsAt: { gt: start } }, include: { attendance: attendanceSelection, user: { select: { id: true, fullName: true, role: { select: { name: true } } } } }, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }] }));
  } catch (error) { next(error); }
});

employeesRouter.patch('/:shopId/shifts/:shiftId/attendance', requireShop, async (req, res, next) => {
  try {
    const { shopId, shiftId } = routeParams(req);
    const { reason, ...punches } = attendanceCorrectionSchema.parse(req.body);
    const attendance = await prisma.$transaction(async (tx) => {
      const shift = await lockScheduledShift(tx, shopId, shiftId);
      if (shift.startsAt > new Date() && !shift.attendance) throw new ApiError(409, 'This shift has not started', 'SHIFT_NOT_STARTED');
      return recordAttendance(tx, req, shift, punches, 'SHIFT_ATTENDANCE_CORRECTED', reason);
    }, attendanceTransaction);
    ok(res, attendance);
  } catch (error) { next(error); }
});

employeesRouter.post('/:shopId/shifts', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = shiftSchema.parse(req.body);
    const shift = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${input.userId} FOR UPDATE`;
      const employee = await tx.user.findFirst({ where: { id: input.userId, status: 'ACTIVE', archivedAt: null, OR: [
        { employeeAssignments: { some: { shopId: params.shopId } } }, { managerAssignments: { some: { shopId: params.shopId } } },
      ] }, select: { id: true } });
      if (!employee) throw new ApiError(403, 'Worker is not active and assigned to this branch', 'EMPLOYEE_SHOP_FORBIDDEN');
      if (await tx.shift.count({ where: { userId: input.userId, startsAt: { lt: input.endsAt }, endsAt: { gt: input.startsAt } } })) {
        throw new ApiError(409, 'This worker already has an overlapping shift', 'SHIFT_OVERLAP');
      }
      const value = await tx.shift.create({ data: { shopId: params.shopId, userId: input.userId, name: input.name, startsAt: input.startsAt, endsAt: input.endsAt } });
      await tx.auditLog.create({ data: { shopId: params.shopId, actorId: req.auth!.userId, module: 'USERS', action: 'SHIFT_CREATED', resourceType: 'shift', resourceId: value.id, requestId: String(req.headers['x-request-id']), afterJson: input } });
      await tx.outboxEvent.create({ data: { type: 'attendance.updated', payload: { shopId: params.shopId } } });
      return value;
    });
    ok(res, shift, 201);
  } catch (error) { next(error); }
});

employeesRouter.delete('/:shopId/shifts/:shiftId', requireShop, async (req, res, next) => {
  try {
    const { shopId, shiftId } = routeParams(req);
    await prisma.$transaction(async (tx) => {
      const shift = await lockScheduledShift(tx, shopId, shiftId);
      if (shift.attendance || shift.startsAt <= new Date()) throw new ApiError(409, 'A started shift or its attendance history cannot be removed', 'SHIFT_HISTORY_PROTECTED');
      await tx.shift.delete({ where: { id: shift.id } });
      await tx.auditLog.create({ data: { shopId, actorId: req.auth!.userId, module: 'USERS', action: 'SHIFT_DELETED', resourceType: 'shift', resourceId: shift.id, requestId: String(req.headers['x-request-id']), beforeJson: shift } });
      await tx.outboxEvent.create({ data: { type: 'attendance.updated', payload: { shopId } } });
    }, attendanceTransaction);
    ok(res, { deleted: true });
  } catch (error) { next(error); }
});
