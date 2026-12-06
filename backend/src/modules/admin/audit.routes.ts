import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { ApiError, ok } from '../../utils/api.js';
import { publicAuditEntry } from '../../utils/audit.js';
import { csvCell } from '../../utils/csv.js';
import { routeParams } from '../../utils/routeParams.js';

export const auditRouter = Router();
const timestamp = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const filter = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  branchId: z.string().max(191).optional(), actorId: z.string().max(191).optional(),
  module: z.string().trim().max(80).optional(), action: z.string().trim().max(191).optional(),
  resourceType: z.string().trim().max(80).optional(), resourceId: z.string().trim().max(191).optional(),
  actorRole: z.enum(['ADMIN', 'MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_STAFF', 'OUTLET']).optional(),
  start: timestamp.optional(), end: timestamp.optional(),
});

function auditFilter(input: z.infer<typeof filter>): Prisma.AuditLogWhereInput {
  if (input.start && input.end && input.start > input.end) throw new ApiError(400, 'Invalid audit date range', 'INVALID_DATE_RANGE');
  return {
    shopId: input.branchId || undefined,
    actorId: input.actorId || undefined,
    actor: input.actorRole ? { role: { name: input.actorRole } } : undefined,
    module: input.module?.toUpperCase() || undefined,
    action: input.action?.toUpperCase() || undefined,
    resourceType: input.resourceType || undefined,
    resourceId: input.resourceId || undefined,
    createdAt: input.start || input.end ? { gte: input.start, lte: input.end } : undefined,
  };
}

const relations = {
  actor: { select: { id: true, fullName: true, role: { select: { name: true } } } },
  shop: { select: { id: true, code: true, name: true } },
} satisfies Prisma.AuditLogInclude;
const orderBy: Prisma.AuditLogOrderByWithRelationInput[] = [{ createdAt: 'desc' }, { id: 'desc' }];

auditRouter.get('/audit-logs', async (req, res, next) => {
  try {
    const input = filter.parse(req.query);
    const where = auditFilter(input);
    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({ where, include: relations, orderBy, skip: (input.page - 1) * input.limit, take: input.limit }),
      prisma.auditLog.count({ where }),
    ]);
    ok(res, { items: items.map(publicAuditEntry), pagination: { page: input.page, limit: input.limit, total, pages: Math.ceil(total / input.limit) } });
  } catch (error) { next(error); }
});

auditRouter.get('/audit-logs.csv', async (req, res, next) => {
  try {
    const where = auditFilter(filter.parse(req.query));
    const data = await prisma.auditLog.findMany({ where, orderBy, include: relations, take: 2001 });
    if (data.length > 2000) throw new ApiError(422, 'Narrow the export to 2,000 audit records', 'AUDIT_EXPORT_TOO_LARGE');
    const rows = ['ID,Time,Branch,Actor ID,Actor,Current actor role,Module,Action,Resource type,Resource ID,Reason,Result,Before,After'];
    for (const entry of data.map(publicAuditEntry)) {
      rows.push([
        entry.id, entry.createdAt.toISOString(), entry.shop?.name, entry.actorId, entry.actor?.fullName,
        entry.actor?.role.name, entry.module, entry.action, entry.resourceType, entry.resourceId, entry.reason,
        entry.result, JSON.stringify(entry.beforeJson), JSON.stringify(entry.afterJson),
      ].map((value) => csvCell(value ?? '')).join(','));
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.attachment('restaurantos-audit.csv').type('text/csv').send(rows.join('\r\n'));
  } catch (error) { next(error); }
});

auditRouter.get('/audit-logs/:id/notes', async (req, res, next) => {
  try {
    const { id } = routeParams(req);
    const { page, limit } = filter.pick({ page: true, limit: true }).parse(req.query);
    const rows = await prisma.auditLog.findMany({
      where: { resourceType: 'audit_record', resourceId: id, action: 'AUDIT_NOTE_ADDED' },
      orderBy, include: relations, take: limit, skip: (page - 1) * limit,
    });
    ok(res, rows.map(publicAuditEntry));
  } catch (error) { next(error); }
});

auditRouter.post('/audit-logs/:id/notes', async (req, res, next) => {
  try {
    const { id } = routeParams(req);
    const { note } = z.object({ note: z.string().trim().min(5).max(500) }).strict().parse(req.body);
    const entry = await prisma.$transaction(async (tx) => {
      const original = await tx.auditLog.findUnique({ where: { id }, select: { id: true, shopId: true } });
      if (!original) throw new ApiError(404, 'Audit evidence not found', 'AUDIT_RECORD_NOT_FOUND');
      return tx.auditLog.create({ data: {
        shopId: original.shopId, actorId: req.auth!.userId, module: 'AUDIT', action: 'AUDIT_NOTE_ADDED',
        resourceType: 'audit_record', resourceId: id, requestId: String(req.headers['x-request-id']), reason: note,
      }, include: relations });
    });
    ok(res, publicAuditEntry(entry), 201);
  } catch (error) { next(error); }
});
