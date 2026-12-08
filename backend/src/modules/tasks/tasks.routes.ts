import { routeParams } from '../../utils/routeParams.js';
import { randomUUID } from 'node:crypto';
import { Prisma, TaskStatus } from '@prisma/client';
import type { Request } from 'express';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { requireAuth, requireRole, requireShop } from '../../middleware/auth.js';
import { ApiError, ok } from '../../utils/api.js';
import { assertUpcomingTaskMutable } from './taskEditPolicy.js';

export const tasksRouter = Router();
tasksRouter.use(requireAuth);

const staffRole = z.enum(['CASHIER', 'WAITER', 'KITCHEN_STAFF', 'OUTLET']);
const ids = z.array(z.string().min(1).max(191)).min(1).max(100);
const targets = {
  memberIds: ids.optional(),
  memberRoles: z.array(staffRole).min(1).max(4).optional(),
  allEmployees: z.literal(true).optional(),
};
type Targets = z.infer<z.ZodObject<typeof targets>>;
const taskFields = {
  title: z.string().trim().min(2).max(160), description: z.string().trim().max(1000).optional(),
  operationalType: z.enum(['WRITTEN_INSTRUCTION', 'CHECKLIST', 'PHOTO_EVIDENCE', 'ORDER_TAKING', 'KITCHEN_OPERATIONS', 'FOOD_PREPARATION', 'REMAINING_FOOD', 'BILLING_RECONCILIATION', 'CUSTOM', 'SERVICE_SHIFT', 'STOCK_CHECK']).optional(),
  photoAllowed: z.boolean().optional(),
  photoRequired: z.boolean().optional(), requiredPhotoCount: z.number().int().min(1).max(10).optional(), approvalRequired: z.boolean().optional(),
  checklist: z.array(z.object({ label: z.string().trim().min(1).max(200), isRequired: z.boolean().default(true) })).max(50).optional(),
  stockItems: z.array(z.object({ name: z.string().trim().min(1).max(160), unit: z.string().trim().min(1).max(20) })).min(1).max(500).optional(),
};
const assignmentSchema = z.object({
  ...taskFields, ...targets,
  scheduledStart: z.coerce.date(), scheduledEnd: z.coerce.date(),
  completionMode: z.enum(['INDIVIDUAL', 'COLLABORATIVE', 'INDIVIDUAL_COPIES']).optional(),
  priority: z.number().int().min(1).max(5).optional(),
});
const taskInclude = {
  members: { include: { user: { select: { id: true, fullName: true } } } },
  checklists: { include: { responses: true }, orderBy: { sortOrder: 'asc' } },
  photoEvidence: { select: { id: true, userId: true, createdAt: true } },
} satisfies Prisma.TaskAssignmentInclude;

function checkWindow(start: Date, end: Date) {
  if (end <= start) throw new ApiError(400, 'End time must be after start time', 'TASK_TIME_RANGE');
}

function hasTargets(input: Targets) {
  return Boolean(input.memberIds || input.memberRoles || input.allEmployees);
}

const activeStaff = { status: 'ACTIVE', archivedAt: null, role: { name: { in: [...staffRole.options] } } } satisfies Prisma.UserWhereInput;

async function taskMembers(tx: Prisma.TransactionClient, shopId: string, input: Targets) {
  if ([input.memberIds, input.memberRoles, input.allEmployees].filter(Boolean).length !== 1) {
    throw new ApiError(400, 'Choose employees, roles or the entire branch', 'TASK_ASSIGNMENT_TARGET');
  }
  const members = await tx.employeeShopAssignment.findMany({
    where: {
      shopId, ...(input.memberIds ? { userId: { in: input.memberIds } } : {}),
      user: { ...activeStaff, ...(input.memberRoles ? { role: { name: { in: input.memberRoles } } } : {}) },
    },
    select: { userId: true }, orderBy: { userId: 'asc' }, take: 101,
  });
  if (input.memberIds && members.length !== new Set(input.memberIds).size) {
    throw new ApiError(400, 'Choose active employees assigned to this branch', 'EMPLOYEE_SHOP_FORBIDDEN');
  }
  if (!members.length || members.length > 100) throw new ApiError(400, 'An assignment needs between 1 and 100 employees', 'TASK_ASSIGNMENT_SIZE');
  return members;
}

function checklistRows(checklist: z.infer<typeof assignmentSchema>['checklist'] = []) {
  return checklist.map((item, sortOrder) => ({ ...item, sortOrder }));
}

async function taskAudit(tx: Prisma.TransactionClient, req: Request, action: string, resourceType: string, resourceId: string, afterJson?: Prisma.InputJsonValue, beforeJson?: Prisma.InputJsonValue, reason?: string) {
  await tx.auditLog.create({ data: { shopId: routeParams(req).shopId, actorId: req.auth!.userId, module: 'TASKS', action, resourceType, resourceId, requestId: String(req.headers['x-request-id']), afterJson, beforeJson, reason } });
}

async function taskChanged(tx: Prisma.TransactionClient, shopId: string, taskId?: string) {
  await tx.outboxEvent.create({ data: { type: 'task.updated', payload: { shopId, ...(taskId ? { taskId } : {}) } } });
}

async function lockTask(tx: Prisma.TransactionClient, shopId: string, taskId: string) {
  await tx.$queryRaw`SELECT id FROM Shop WHERE id = ${shopId} FOR UPDATE`;
  if (!await tx.shop.findFirst({where:{id:shopId,deletedAt:null}})) throw new ApiError(409,'Branch deleted','BRANCH_DELETED');
  await tx.$queryRaw`SELECT id FROM TaskAssignment WHERE id = ${taskId} AND shopId = ${shopId} FOR UPDATE`;
  const task = await tx.taskAssignment.findFirst({ where: { id: taskId, shopId }, include: taskInclude });
  if (!task) throw new ApiError(404, 'Task not found', 'TASK_NOT_FOUND');
  return task;
}

const pageInput = z.coerce.number().int().min(1).max(10000).default(1);
const liveStatuses: TaskStatus[] = ['SCHEDULED','AVAILABLE','IN_PROGRESS','AWAITING_EVIDENCE'];
function timingWhere(timing: string | undefined, now: Date): Prisma.TaskAssignmentWhereInput {
  switch (timing) {
    case 'FUTURE': return { status: { in: liveStatuses }, scheduledStart: { gt: now }, scheduledEnd: { gt: now } };
    case 'ONGOING': return { status: { in: liveStatuses }, scheduledStart: { lte: now }, scheduledEnd: { gt: now } };
    case 'OVERDUE': return { OR: [{ status: 'OVERDUE' }, { status: { in: liveStatuses }, operationalType: { not: 'SERVICE_SHIFT' }, scheduledEnd: { lte: now } }] };
    case 'COMPLETED': return { OR: [{ status: 'COMPLETED' }, { status: { in: liveStatuses }, operationalType: 'SERVICE_SHIFT', scheduledEnd: { lte: now } }] };
    case 'REVIEW': return { status: 'AWAITING_APPROVAL' };
    case 'CANCELLED': return { status: { in: ['CANCELLED','REJECTED'] } };
    default: return {};
  }
}
// The Shops overview never needs checklist bodies, photo metadata or all historical tasks.
const progressSelect = { id: true, title: true, status: true, operationalType: true, scheduledStart: true, scheduledEnd: true, members: { select: { status: true, userId: true } } } satisfies Prisma.TaskAssignmentSelect;
tasksRouter.get('/:shopId/progress', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    const { after, afterId, asOf } = z.object({ after: z.coerce.date().optional(), afterId: z.string().min(1).max(191).optional(), asOf: z.coerce.date().optional() }).parse(req.query);
    if (Boolean(after) !== Boolean(afterId) || (after && !asOf)) throw new ApiError(400, 'Invalid task page', 'TASK_PAGE_INVALID');
    const now = asOf ?? new Date();
    const complete = timingWhere('COMPLETED', now);
    const pending: Prisma.TaskAssignmentWhereInput = { shopId, status: { notIn: ['COMPLETED','CANCELLED','REJECTED'] }, NOT: complete };
    const where: Prisma.TaskAssignmentWhereInput = { AND: [pending, ...(after && afterId ? [{ OR: [{ scheduledStart: { gt: after } }, { scheduledStart: after, id: { gt: afterId } }] }] : [])] };
    const [rows, total, completed, pendingTotal] = await Promise.all([
      prisma.taskAssignment.findMany({ where, select: progressSelect, orderBy: [{ scheduledStart: 'asc' }, { id: 'asc' }], take: 11 }),
      after ? Promise.resolve(undefined) : prisma.taskAssignment.count({ where: { shopId } }),
      after ? Promise.resolve(undefined) : prisma.taskAssignment.count({ where: { shopId, AND: [complete] } }),
      after ? Promise.resolve(undefined) : prisma.taskAssignment.count({ where: pending }),
    ]);
    const items = rows.slice(0, 10), last = items.at(-1);
    ok(res, { items, total, completed, pendingTotal, asOf: now.toISOString(), next: rows.length > 10 && last ? { after: last.scheduledStart.toISOString(), afterId: last.id } : null });
  } catch (error) { next(error); }
});

tasksRouter.get('/:shopId/assignments/:taskId', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const { shopId, taskId } = routeParams(req);
    const task = await prisma.taskAssignment.findFirst({ where: { id: taskId, shopId }, include: taskInclude });
    if (!task) throw new ApiError(404, 'Task not found', 'TASK_NOT_FOUND');
    ok(res, task);
  } catch (error) { next(error); }
});

tasksRouter.get('/:shopId/assignments', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    const { page, status, timing, search, summary } = z.object({ page: pageInput, status: z.enum(TaskStatus).optional(), timing: z.enum(['FUTURE','ONGOING','OVERDUE','COMPLETED','REVIEW','CANCELLED']).optional(), search: z.string().trim().max(160).default(''), summary: z.literal('true').optional() }).parse(req.query);
    const where: Prisma.TaskAssignmentWhereInput = { shopId, AND: [{ status }, timingWhere(timing, new Date()), ...(search ? [{ title: { contains: search } }] : [])] };
    const [items, total] = await Promise.all([
      summary === 'true'
        ? prisma.taskAssignment.findMany({ where, select: { id: true, title: true, status: true, operationalType: true, scheduledStart: true, scheduledEnd: true }, orderBy: [{ scheduledStart: timing === 'FUTURE' ? 'asc' : 'desc' }, { id: 'desc' }], skip: (page - 1) * 20, take: 20 })
        : prisma.taskAssignment.findMany({ where, include: taskInclude, orderBy: [{ scheduledStart: timing === 'FUTURE' ? 'asc' : 'desc' }, { id: 'desc' }], skip: (page - 1) * 20, take: 20 }),
      prisma.taskAssignment.count({ where }),
    ]);
    ok(res, { items, total, page, pages: Math.ceil(total / 20) });
  } catch (error) { next(error); }
});

tasksRouter.get('/:shopId/assignees', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    const { page, search } = z.object({ page: pageInput, search: z.string().trim().max(100).default('') }).parse(req.query);
    const where = { ...activeStaff, employeeAssignments: { some: { shopId } }, ...(search ? { fullName: { contains: search } } : {}) };
    const [items, total, branch] = await Promise.all([
      prisma.user.findMany({ where, select: { id: true, fullName: true, role: { select: { name: true } } }, orderBy: [{ fullName: 'asc' }, { id: 'asc' }], skip: (page - 1) * 20, take: 20 }),
      prisma.user.count({ where }),
      prisma.shop.findUnique({where:{id:shopId},select:{timezone:true,settings:{select:{timezone:true}}}}),
    ]);
    ok(res, { items, total, page, pages: Math.ceil(total / 20), timezone: branch?.settings?.timezone ?? branch?.timezone ?? 'Asia/Kolkata' });
  } catch (error) { next(error); }
});

tasksRouter.get('/:shopId', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const { start, end, summary } = z.object({ start: z.coerce.date().optional(), end: z.coerce.date().optional(), summary:z.literal('true').optional() }).parse(req.query);
    if ((start && !end) || (!start && end) || (start && end && end <= start)) throw new ApiError(400, 'Choose a valid schedule range', 'TASK_TIME_RANGE');
    const where:Prisma.TaskAssignmentWhereInput={shopId: params.shopId, ...(start && end ? { scheduledStart: { lt: end }, scheduledEnd: { gt: start } } : {}), ...(['ADMIN', 'MANAGER'].includes(req.auth!.role) ? {} : { members: { some: { userId: req.auth!.userId } } })};
    const tasks = summary==='true'
      ? await prisma.taskAssignment.findMany({where,select:{id:true,title:true,status:true,description:true,operationalType:true,scheduledStart:true,scheduledEnd:true},orderBy:{scheduledStart:'asc'}})
      : await prisma.taskAssignment.findMany({where,include:taskInclude,orderBy:{scheduledStart:'asc'}});

    ok(res, tasks);
  } catch (error) { next(error); }
});

tasksRouter.post('/:shopId', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    const input = assignmentSchema.parse(req.body);
    checkWindow(input.scheduledStart, input.scheduledEnd);
    const task = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM Shop WHERE id = ${shopId} FOR UPDATE`;
      if (!await tx.shop.findFirst({where:{id:shopId,active:true,deletedAt:null}})) throw new ApiError(409,'Branch unavailable','BRANCH_DELETED');
      const members = await taskMembers(tx, shopId, input);
      const completionMode = input.completionMode ?? (members.length > 1 ? 'COLLABORATIVE' : 'INDIVIDUAL');
      if (completionMode === 'INDIVIDUAL' && members.length !== 1) throw new ApiError(400, 'Individual assignments need one employee', 'TASK_ASSIGNMENT_SIZE');
      const groups = completionMode === 'INDIVIDUAL_COPIES' ? members.map((member) => [member]) : [members];
      const assignments = groups.map((group) => ({ id: randomUUID(), group }));
      const base = { shopId, title: input.title, description: input.description, operationalType: input.operationalType, scheduledStart: input.scheduledStart, scheduledEnd: input.scheduledEnd, completionMode, priority: input.priority, photoAllowed: input.photoAllowed ?? input.photoRequired ?? false, photoRequired: input.photoRequired, requiredPhotoCount: input.photoRequired ? input.requiredPhotoCount ?? 1 : 0, approvalRequired: input.approvalRequired, stockItems: input.operationalType === 'STOCK_CHECK' ? input.stockItems ?? undefined : undefined };
      const checklist = checklistRows(input.checklist);
      await tx.taskAssignment.createMany({ data: assignments.map(({ id }) => ({ ...base, id })) });
      await tx.taskAssignmentMember.createMany({ data: assignments.flatMap(({ id, group }) => group.map((member) => ({ assignmentId: id, ...member }))) });
      if (checklist.length) await tx.taskChecklist.createMany({ data: assignments.flatMap(({ id }) => checklist.map((item) => ({ assignmentId: id, ...item }))) });
      if (input.operationalType === 'STOCK_CHECK' && input.stockItems?.length) {
        let category = await tx.inventoryCategory.findFirst({ where: { shopId, name: 'Stock check items' } });
        if (!category) category = await tx.inventoryCategory.create({ data: { shopId, name: 'Stock check items' } });
        for (const stockItem of input.stockItems) {
          const existing = await tx.inventoryItem.findFirst({ where: { shopId, name: stockItem.name } });
          if (!existing) await tx.inventoryItem.create({ data: { shopId, categoryId: category.id, name: stockItem.name, unit: stockItem.unit, quantity: '0', stockValue: '0', minimum: '0' } });
        }
      }
      const assignmentIds = assignments.map(({ id }) => id);
      await taskAudit(tx, req, 'TASK_CREATED', 'task', assignmentIds[0], { title: input.title, completionMode, assignmentIds, memberIds: members.map(({ userId }) => userId) });
      await tx.outboxEvent.createMany({data:assignmentIds.map(taskId=>({type:'push.task.assigned',payload:{shopId,taskId}}))});
      await taskChanged(tx, shopId, assignmentIds.length === 1 ? assignmentIds[0] : undefined);
      const created = await tx.taskAssignment.findUniqueOrThrow({ where: { id: assignmentIds[0] } });
      return { ...created, createdCount: assignmentIds.length };
    });
    ok(res, task, 201);
  } catch (error) { next(error); }
});

const completeSchema = z.object({ checklistIds: z.array(z.string().min(1).max(191)).max(50).default([]) });
tasksRouter.post('/:shopId/:taskId/complete', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const input = completeSchema.parse(req.body);
    const { shopId, taskId } = params;
    const userId = req.auth!.userId;
    const completed = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM TaskAssignment WHERE id = ${taskId} AND shopId = ${shopId} FOR UPDATE`;
      const task = await tx.taskAssignment.findFirst({
        where: { id: taskId, shopId, members: { some: { userId } } },
        include: { members: true, checklists: true, photoEvidence: { where: { userId }, select: { id: true } } },
      });
      if (!task) throw new ApiError(404, 'Task not found or not assigned to you', 'TASK_NOT_FOUND');
      const member = task.members.find((row) => row.userId === userId)!;
      if (req.auth!.role === 'OUTLET' && task.operationalType === 'SERVICE_SHIFT') throw new ApiError(409, 'Service shifts end automatically', 'SERVICE_SHIFT_AUTO_COMPLETE');
      if (['CANCELLED', 'REJECTED', 'AWAITING_APPROVAL', 'OVERDUE'].includes(member.status)) throw new ApiError(409, 'This assignment is closed', 'TASK_CLOSED');
      if (member.status === 'COMPLETED') return tx.taskAssignment.findUniqueOrThrow({ where: { id: task.id } });
      if (['COMPLETED', 'CANCELLED', 'REJECTED', 'AWAITING_APPROVAL'].includes(task.status)) throw new ApiError(409, 'Task is closed', 'TASK_CLOSED');
      const now = new Date();
      if (task.scheduledStart > now) throw new ApiError(409, 'Task is not scheduled to start yet', 'TASK_NOT_STARTED');
      if (task.scheduledEnd <= now) throw new ApiError(409, 'Task deadline passed; ask a manager to reopen or extend it', 'TASK_DEADLINE_PASSED');
      const earliestCompletion = new Date(Math.max(task.scheduledStart.getTime(), task.scheduledEnd.getTime() - 5 * 60 * 1000));
      if (now < earliestCompletion) throw new ApiError(409, 'Task completion unlocks during the final five minutes of its scheduled time', 'TASK_COMPLETION_TOO_EARLY');
      const ids = new Set(input.checklistIds);
      if ([...ids].some((id) => !task.checklists.some((item) => item.id === id))) throw new ApiError(400, 'Select checklist items from this task', 'CHECKLIST_INVALID');
      if (task.checklists.some((item) => item.isRequired && !ids.has(item.id))) throw new ApiError(400, 'All required checklist items must be completed', 'CHECKLIST_INCOMPLETE');
      if (task.photoRequired && task.photoEvidence.length < Math.max(1, task.requiredPhotoCount)) throw new ApiError(400, 'Required photo evidence is missing', 'PHOTO_REQUIRED');
      await tx.taskAssignmentMember.update({ where: { id: member.id }, data: { status: 'COMPLETED' } });
      if (ids.size) await tx.taskChecklistResponse.createMany({ data: [...ids].map((checklistId) => ({ checklistId, userId, completed: true, completedAt: now })), skipDuplicates: true });
      await tx.taskCompletionRecord.create({ data: { assignmentId: task.id, shopId, userId } });
      const remaining = task.members.some((row) => row.userId !== userId && row.status !== 'COMPLETED');
      const status = remaining ? 'IN_PROGRESS' : task.approvalRequired ? 'AWAITING_APPROVAL' : 'COMPLETED';
      const value = await tx.taskAssignment.update({ where: { id: task.id }, data: { status, completedAt: status === 'COMPLETED' ? now : null, actualStart: task.actualStart ?? now } });
      await taskAudit(tx, req, remaining ? 'TASK_MEMBER_COMPLETED' : 'TASK_COMPLETED', 'task', task.id, { status });
      await taskChanged(tx, shopId, task.id);
      return value;
    });
    ok(res, completed);
  } catch (error) { next(error); }
});

tasksRouter.patch('/:shopId/:taskId', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const { shopId, taskId } = routeParams(req);
    const input = assignmentSchema.partial().extend({ upcomingOnly: z.literal(true).optional() }).parse(req.body);
    const updated = await prisma.$transaction(async (tx) => {
      const task = await lockTask(tx, shopId, taskId);
      const upcomingOnly = req.auth!.role === 'MANAGER' || input.upcomingOnly;
      if (upcomingOnly) assertUpcomingTaskMutable(task, new Date());
      if (!['SCHEDULED', 'AVAILABLE', 'OVERDUE'].includes(task.status) || task.actualStart || task.photoEvidence.length) {
        throw new ApiError(409, 'Tasks with recorded work cannot be edited', 'TASK_EDIT_STATE');
      }
      const scheduledStart = input.scheduledStart ?? task.scheduledStart;
      const scheduledEnd = input.scheduledEnd ?? task.scheduledEnd;
      checkWindow(scheduledStart, scheduledEnd);
      if (upcomingOnly && scheduledStart <= new Date()) throw new ApiError(400, 'Choose a future start time', 'TASK_TIME_RANGE');
      const members = hasTargets(input) ? await taskMembers(tx, shopId, input) : null;
      const completionMode = input.completionMode ?? task.completionMode;
      if (completionMode !== 'COLLABORATIVE' && (members?.length ?? task.members.length) !== 1) throw new ApiError(400, 'An individual task needs one employee. Create a new set of copies to assign several employees.', 'TASK_ASSIGNMENT_SIZE');
      if (members) {
        await tx.taskAssignmentMember.deleteMany({ where: { assignmentId: taskId } });
        await tx.taskAssignmentMember.createMany({ data: members.map((member) => ({ assignmentId: taskId, ...member })) });
      }
      if (input.checklist) {
        await tx.taskChecklist.deleteMany({ where: { assignmentId: taskId } });
        if (input.checklist.length) await tx.taskChecklist.createMany({ data: checklistRows(input.checklist).map((item) => ({ assignmentId: taskId, ...item })) });
      }
      const photoRequired = input.photoRequired ?? task.photoRequired;
      const stockItems = input.operationalType === 'STOCK_CHECK'
        ? (input.stockItems ?? (Array.isArray(task.stockItems) ? task.stockItems : undefined)) as Prisma.InputJsonValue | undefined
        : undefined;
      const value = await tx.taskAssignment.update({ where: { id: taskId }, data: { title: input.title, description: input.description, operationalType: input.operationalType, scheduledStart, scheduledEnd, completionMode, priority: input.priority, photoAllowed: input.photoAllowed ?? (input.photoRequired === undefined ? task.photoAllowed : photoRequired), photoRequired, requiredPhotoCount: photoRequired ? input.requiredPhotoCount ?? Math.max(1, task.requiredPhotoCount) : 0, approvalRequired: input.approvalRequired, stockItems }, include: taskInclude });
      if(members) await tx.outboxEvent.create({data:{type:'push.task.assigned',payload:{shopId,taskId}}});
      await taskAudit(tx, req, 'TASK_UPDATED', 'task', taskId, JSON.parse(JSON.stringify(value)), JSON.parse(JSON.stringify(task)));
      await taskChanged(tx, shopId, taskId);
      return value;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

tasksRouter.post('/:shopId/:taskId/cancel', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const { shopId, taskId } = routeParams(req);
    const input = z.object({ reason: z.string().trim().min(3).max(300), upcomingOnly: z.literal(true).optional() }).parse(req.body);
    const updated = await prisma.$transaction(async (tx) => {
      const task = await lockTask(tx, shopId, taskId);
      const upcomingOnly = req.auth!.role === 'MANAGER' || input.upcomingOnly;
      if (upcomingOnly) assertUpcomingTaskMutable(task, new Date());
      if (['COMPLETED', 'REJECTED', 'CANCELLED'].includes(task.status)) throw new ApiError(409, 'This task is closed', 'TASK_CLOSED');
      const value = await tx.taskAssignment.update({ where: { id: taskId }, data: { status: 'CANCELLED' } });
      await taskAudit(tx, req, 'TASK_CANCELLED', 'task', taskId, { status: value.status }, { status: task.status }, input.reason);
      await taskChanged(tx, shopId, taskId);
      return value;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

tasksRouter.post('/:shopId/:taskId/reopen', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const { shopId, taskId } = routeParams(req);
    const input = z.object({ scheduledEnd: z.coerce.date(), reason: z.string().trim().min(3).max(300) }).parse(req.body);
    const now = new Date();
    if (input.scheduledEnd <= now) throw new ApiError(400, 'The new deadline must be in the future', 'TASK_TIME_RANGE');
    const updated = await prisma.$transaction(async (tx) => {
      const task = await lockTask(tx, shopId, taskId);
      if (task.scheduledEnd > now && task.status !== 'OVERDUE') throw new ApiError(409, 'Only overdue tasks can be reopened', 'TASK_REOPEN_STATE');
      if (['COMPLETED', 'CANCELLED', 'REJECTED', 'AWAITING_APPROVAL'].includes(task.status)) throw new ApiError(409, 'This task cannot be reopened', 'TASK_REOPEN_STATE');
      if (input.scheduledEnd <= task.scheduledEnd) throw new ApiError(400, 'The new deadline must extend the current deadline', 'TASK_TIME_RANGE');
      const status = task.actualStart ? 'IN_PROGRESS' : 'AVAILABLE';
      const value = await tx.taskAssignment.update({ where: { id: taskId }, data: { scheduledEnd: input.scheduledEnd, status }, include: taskInclude });
      await taskAudit(tx, req, 'TASK_REOPENED', 'task', taskId, { status, scheduledEnd: input.scheduledEnd.toISOString() }, { status: task.status, scheduledEnd: task.scheduledEnd.toISOString() }, input.reason);
      await taskChanged(tx, shopId, taskId);
      return value;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

tasksRouter.post('/:shopId/:taskId/duplicate', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const { shopId, taskId } = routeParams(req);
    const input = z.object({ scheduledStart: z.coerce.date(), scheduledEnd: z.coerce.date(), ...targets }).parse(req.body);
    checkWindow(input.scheduledStart, input.scheduledEnd);
    const duplicated = await prisma.$transaction(async (tx) => {
      const task = await lockTask(tx, shopId, taskId);
      const members = await taskMembers(tx, shopId, hasTargets(input) ? input : { memberIds: task.members.map(({ userId }) => userId) });
      const completionMode = members.length > 1 ? 'COLLABORATIVE' : 'INDIVIDUAL';
      const value = await tx.taskAssignment.create({ data: { shopId, title: `${task.title.slice(0, 155)} copy`, description: task.description, operationalType: task.operationalType, scheduledStart: input.scheduledStart, scheduledEnd: input.scheduledEnd, completionMode, priority: task.priority, photoAllowed: task.photoAllowed, photoRequired: task.photoRequired, requiredPhotoCount: task.requiredPhotoCount, approvalRequired: task.approvalRequired, members: { create: members }, checklists: { create: task.checklists.map(({ label, isRequired, sortOrder }) => ({ label, isRequired, sortOrder })) } } });
      await tx.outboxEvent.create({data:{type:'push.task.assigned',payload:{shopId,taskId:value.id}}});
      await taskAudit(tx, req, 'TASK_DUPLICATED', 'task', value.id, { sourceTaskId: taskId });
      await taskChanged(tx, shopId, value.id);
      return value;
    });
    ok(res, duplicated, 201);
  } catch (error) { next(error); }
});

tasksRouter.post('/:shopId/:taskId/approve', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const { shopId, taskId } = routeParams(req);
    const input = z.object({ decision: z.enum(['APPROVE', 'REJECT']), reason: z.string().trim().min(3).max(300).optional() }).parse(req.body);
    if (input.decision === 'REJECT' && !input.reason) throw new ApiError(400, 'Explain why the task was rejected', 'TASK_REASON_REQUIRED');
    const updated = await prisma.$transaction(async (tx) => {
      const task = await lockTask(tx, shopId, taskId);
      if (task.status !== 'AWAITING_APPROVAL') throw new ApiError(409, 'Task is not awaiting approval', 'TASK_APPROVAL_STATE');
      const approved = input.decision === 'APPROVE';
      const value = await tx.taskAssignment.update({ where: { id: taskId }, data: { status: approved ? 'COMPLETED' : 'REJECTED', completedAt: approved ? new Date() : null } });
      await taskAudit(tx, req, approved ? 'TASK_APPROVED' : 'TASK_REJECTED', 'task', taskId, { status: value.status }, { status: task.status }, input.reason);
      await taskChanged(tx, shopId, taskId);
      return value;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

const templateSchema = z.object({ ...taskFields, recurrence: z.enum(['NONE', 'DAILY', 'WEEKLY', 'CUSTOM']).optional() });
const templateInclude = { checklists: { orderBy: { sortOrder: 'asc' } }, schedules: { orderBy: { startsAt: 'desc' }, take: 20 } } satisfies Prisma.TaskTemplateInclude;

async function lockTemplate(tx: Prisma.TransactionClient, shopId: string, templateId: string) {
  await tx.$queryRaw`SELECT id FROM TaskTemplate WHERE id = ${templateId} AND shopId = ${shopId} FOR UPDATE`;
  const template = await tx.taskTemplate.findFirst({ where: { id: templateId, shopId } });
  if (!template) throw new ApiError(404, 'Template not found', 'TASK_TEMPLATE_NOT_FOUND');
  return template;
}

tasksRouter.get('/:shopId/templates', requireRole('MANAGER', 'WAITER', 'CASHIER', 'KITCHEN_STAFF', 'OUTLET'), requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    ok(res, await prisma.taskTemplate.findMany({ where: { shopId, active: req.query.archived !== 'true' }, include: templateInclude, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }));
  } catch (error) { next(error); }
});

tasksRouter.post('/:shopId/templates', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const { shopId } = routeParams(req);
    const input = templateSchema.parse(req.body);
    const template = await prisma.$transaction(async (tx) => {
      const value = await tx.taskTemplate.create({ data: { shopId, title: input.title, description: input.description, operationalType: input.operationalType, photoAllowed: input.photoAllowed ?? input.photoRequired ?? false, recurrence: input.recurrence, photoRequired: input.photoRequired, requiredPhotoCount: input.photoRequired ? input.requiredPhotoCount ?? 1 : 0, approvalRequired: input.approvalRequired, checklists: { create: checklistRows(input.checklist) } } });
      await taskAudit(tx, req, 'TASK_TEMPLATE_CREATED', 'task_template', value.id, input);
      await taskChanged(tx, shopId);
      return value;
    });
    ok(res, template, 201);
  } catch (error) { next(error); }
});

tasksRouter.patch('/:shopId/templates/:templateId', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const { shopId, templateId } = routeParams(req);
    const input = templateSchema.partial().parse(req.body);
    const updated = await prisma.$transaction(async (tx) => {
      const template = await lockTemplate(tx, shopId, templateId);
      if (!template.active) throw new ApiError(409, 'Restore the template before editing', 'TASK_TEMPLATE_ARCHIVED');
      if (input.recurrence && input.recurrence !== template.recurrence && await tx.taskSchedule.count({ where: { templateId, active: true } })) {
        throw new ApiError(409, 'Stop active schedules before changing how often the task repeats', 'TASK_SCHEDULE_ACTIVE');
      }
      const before = await tx.taskTemplateChecklist.findMany({ where: { templateId }, orderBy: { sortOrder: 'asc' } });
      if (input.checklist) {
        await tx.taskTemplateChecklist.deleteMany({ where: { templateId } });
        if (input.checklist.length) await tx.taskTemplateChecklist.createMany({ data: checklistRows(input.checklist).map((item) => ({ templateId, ...item })) });
      }
      const photoRequired = input.photoRequired ?? template.photoRequired;
      const value = await tx.taskTemplate.update({ where: { id: templateId }, data: { title: input.title, description: input.description, operationalType: input.operationalType, photoAllowed: input.photoAllowed ?? photoRequired, recurrence: input.recurrence, photoRequired, requiredPhotoCount: photoRequired ? input.requiredPhotoCount ?? Math.max(1, template.requiredPhotoCount) : 0, approvalRequired: input.approvalRequired }, include: { checklists: { orderBy: { sortOrder: 'asc' } } } });
      await taskAudit(tx, req, 'TASK_TEMPLATE_UPDATED', 'task_template', templateId, JSON.parse(JSON.stringify(value)), JSON.parse(JSON.stringify({ ...template, checklists: before })));
      await taskChanged(tx, shopId);
      return value;
    });
    ok(res, updated);
  } catch (error) { next(error); }
});

for (const action of ['archive', 'restore'] as const) {
  tasksRouter.post(`/:shopId/templates/:templateId/${action}`, requireRole('MANAGER'), requireShop, async (req, res, next) => {
    try {
      const { shopId, templateId } = routeParams(req);
      const active = action === 'restore';
      const result = await prisma.$transaction(async (tx) => {
        const template = await lockTemplate(tx, shopId, templateId);
        if (template.active === active) return template;
        const value = await tx.taskTemplate.update({ where: { id: templateId }, data: { active } });
        if (!active) await tx.taskSchedule.updateMany({ where: { templateId, shopId, active: true }, data: { active: false } });
        await taskAudit(tx, req, active ? 'TASK_TEMPLATE_RESTORED' : 'TASK_TEMPLATE_ARCHIVED', 'task_template', templateId, { active }, { active: template.active });
        await taskChanged(tx, shopId);
        return value;
      });
      ok(res, result);
    } catch (error) { next(error); }
  });
}

tasksRouter.post('/:shopId/templates/:templateId/schedule', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const { shopId, templateId } = routeParams(req);
    const input = z.object({ startsAt: z.coerce.date(), endsAt: z.coerce.date(), recurrenceRule: z.string().regex(/^EVERY_DAYS:(?:[1-9]|[1-9][0-9]|[12][0-9]{2}|3[0-5][0-9]|36[0-5])$/).optional(), ...targets }).parse(req.body);
    checkWindow(input.startsAt, input.endsAt);
    const schedule = await prisma.$transaction(async (tx) => {
      const template = await lockTemplate(tx, shopId, templateId);
      if (!template.active) throw new ApiError(409, 'Restore the template before scheduling', 'TASK_TEMPLATE_ARCHIVED');
      if ((template.recurrence === 'CUSTOM') !== Boolean(input.recurrenceRule)) throw new ApiError(400, 'Custom schedules need a day interval', 'INVALID_SCHEDULE');
      const members = await taskMembers(tx, shopId, input);
      const value = await tx.taskSchedule.create({ data: { templateId, shopId, startsAt: input.startsAt, endsAt: input.endsAt, recurrenceRule: input.recurrenceRule, memberIds: members.map(({ userId }) => userId), nextOccurrenceAt: input.startsAt } });
      await taskAudit(tx, req, 'TASK_SCHEDULE_CREATED', 'task_schedule', value.id, JSON.parse(JSON.stringify(value)));
      await taskChanged(tx, shopId);
      return value;
    });
    ok(res, schedule, 201);
  } catch (error) { next(error); }
});

tasksRouter.post('/:shopId/templates/:templateId/schedules/:scheduleId/cancel', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const { shopId, templateId, scheduleId } = routeParams(req);
    const schedule = await prisma.$transaction(async (tx) => {
      const result = await tx.taskSchedule.updateMany({ where: { id: scheduleId, shopId, templateId, active: true }, data: { active: false } });
      if (!result.count) throw new ApiError(404, 'Active schedule not found', 'TASK_SCHEDULE_NOT_FOUND');
      await taskAudit(tx, req, 'TASK_SCHEDULE_CANCELLED', 'task_schedule', scheduleId, { active: false }, { active: true });
      await taskChanged(tx, shopId);
      return tx.taskSchedule.findUniqueOrThrow({ where: { id: scheduleId } });
    });
    ok(res, schedule);
  } catch (error) { next(error); }
});
