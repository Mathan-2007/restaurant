import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { ApiError, ok } from '../../utils/api.js';
import { csvCell } from '../../utils/csv.js';
import { publicAuditEntry } from '../../utils/audit.js';
import { routeParams } from '../../utils/routeParams.js';

export const explorerRouter = Router();

type Fields = { search: string[]; date?: string; status?: string; scope?: 'shopId' | 'id' | 'category' | 'item'; title: string; columns: string[]; auditType?: string };

// The registry is the only source of model names, searchable fields, sorting fields and projections.
const models = {
  branches: ['shop', { title: 'Branches', scope: 'id', search: ['code', 'name', 'address'], columns: ['id', 'name', 'code', 'timezone', 'active', 'isOpen', 'createdAt'], date: 'createdAt', auditType: 'shop' }],
  users: ['user', { title: 'Users', search: ['fullName', 'email'], status: 'status', columns: ['id', 'fullName', 'email', 'status', 'createdAt', 'archivedAt'], date: 'createdAt', auditType: 'user' }],
  categories: ['menuCategory', { title: 'Menu categories', scope: 'shopId', search: ['name'], columns: ['id', 'shopId', 'name', 'active'], auditType: 'menu_category' }],
  menu: ['menuItem', { title: 'Menu items', scope: 'category', search: ['name', 'description'], columns: ['id', 'name', 'description', 'price', 'active', 'soldOut'], auditType: 'menu_item' }],
  tables: ['restaurantTable', { title: 'Tables', scope: 'shopId', search: ['number', 'name'], status: 'status', columns: ['id', 'shopId', 'number', 'name', 'capacity', 'status', 'active'], auditType: 'restaurant_table' }],
  reservations: ['tableReservation', { title: 'Reservations', scope: 'shopId', search: ['customerName'], status: 'status', columns: ['id', 'shopId', 'customerName', 'reservedAt', 'partySize', 'status', 'tableId'], date: 'reservedAt', auditType: 'reservation' }],
  orders: ['order', { title: 'Orders', scope: 'shopId', search: ['orderNumber'], status: 'status', columns: ['id', 'shopId', 'orderNumber', 'type', 'status', 'subtotal', 'tax', 'total', 'recognizedAt', 'createdAt'], date: 'createdAt', auditType: 'order' }],
  tickets: ['kitchenTicket', { title: 'Kitchen tickets', scope: 'shopId', search: ['orderId'], status: 'status', columns: ['id', 'shopId', 'orderId', 'revisionNumber', 'status', 'createdAt'], date: 'createdAt', auditType: 'kitchen_ticket' }],
  invoices: ['invoice', { title: 'Invoices', scope: 'shopId', search: ['invoiceNumber', 'orderId'], columns: ['id', 'shopId', 'invoiceNumber', 'orderId', 'subtotal', 'tax', 'total', 'createdAt'], date: 'createdAt', auditType: 'invoice' }],
  payments: ['payment', { title: 'Payments', scope: 'shopId', search: ['orderId', 'invoiceId', 'reference'], status: 'status', columns: ['id', 'shopId', 'orderId', 'invoiceId', 'amount', 'status', 'methodCode', 'verification', 'reference', 'confirmedById', 'createdAt'], date: 'createdAt', auditType: 'payment' }],
  refunds: ['refund', { title: 'Refunds', scope: 'shopId', search: ['paymentId', 'reason'], status: 'status', columns: ['id', 'shopId', 'paymentId', 'amount', 'reason', 'status', 'payoutMethod', 'reviewedAt', 'createdAt'], date: 'createdAt', auditType: 'refund' }],
  tasks: ['taskAssignment', { title: 'Tasks', scope: 'shopId', search: ['title', 'description'], status: 'status', columns: ['id', 'shopId', 'title', 'status', 'priority', 'scheduledStart', 'scheduledEnd', 'completedAt'], date: 'scheduledStart', auditType: 'task' }],
  shifts: ['shift', { title: 'Shifts', scope: 'shopId', search: ['name', 'userId'], columns: ['id', 'shopId', 'userId', 'name', 'startsAt', 'endsAt'], date: 'startsAt', auditType: 'shift' }],
  payroll: ['payroll', { title: 'Payroll', scope: 'shopId', search: ['userId'], status: 'status', columns: ['id', 'shopId', 'userId', 'periodStart', 'periodEnd', 'netPay', 'status', 'paidAt'], date: 'periodEnd', auditType: 'payroll' }],
  ingredients: ['inventoryItem', { title: 'Ingredients', scope: 'shopId', search: ['name', 'unit'], columns: ['id', 'shopId', 'name', 'unit', 'quantity', 'minimum', 'stockValue'], auditType: 'inventory_item' }],
  movements: ['inventoryTransaction', { title: 'Stock movements', scope: 'item', search: ['itemId', 'type', 'sourceId'], columns: ['id', 'itemId', 'type', 'quantity', 'balanceAfter', 'movementCost', 'valueAfter', 'sourceType', 'sourceId', 'createdAt'], date: 'createdAt' }],
  suppliers: ['supplier', { title: 'Suppliers', search: ['code', 'name'], columns: ['id', 'code', 'name', 'active', 'createdAt', 'archivedAt'], date: 'createdAt', auditType: 'supplier' }],
  purchases: ['purchase', { title: 'Purchases', scope: 'shopId', search: ['purchaseNumber', 'supplierInvoice'], status: 'status', columns: ['id', 'shopId', 'supplierId', 'purchaseNumber', 'supplierInvoice', 'total', 'status', 'paymentStatus', 'purchaseDate'], date: 'purchaseDate', auditType: 'purchase' }],
  expenses: ['expense', { title: 'Expenses', scope: 'shopId', search: ['expenseNumber', 'category', 'vendorName'], status: 'status', columns: ['id', 'shopId', 'expenseNumber', 'category', 'vendorName', 'amount', 'status', 'paymentStatus', 'expenseDate'], date: 'expenseDate', auditType: 'expense' }],
  preparation: ['foodPreparationRecord', { title: 'Preparation', scope: 'shopId', search: ['menuItemId', 'notes'], columns: ['id', 'shopId', 'menuItemId', 'planned', 'actual', 'wasted', 'notes', 'startedAt', 'completedAt'], date: 'completedAt', auditType: 'food_preparation' }],
  remaining: ['remainingFoodRecord', { title: 'Remaining food', scope: 'shopId', search: ['menuItemId', 'recordedById', 'reviewStatus'], columns: ['id', 'shopId', 'menuItemId', 'expected', 'actual', 'discrepancy', 'recordedById', 'createdAt', 'reviewStatus', 'reviewedById', 'reviewedAt', 'carryForward', 'dispose'], date: 'createdAt', auditType: 'remaining_food' }],
  journals: ['accountingJournal', { title: 'Journal entries', scope: 'shopId', search: ['kind', 'sourceId'], columns: ['id', 'shopId', 'date', 'currency', 'kind', 'sourceId', 'actorId'], date: 'date' }],
} satisfies Record<string, [keyof typeof prisma, Fields]>;

type Queryable = {
  findMany(input: Record<string, unknown>): Promise<Record<string, unknown>[]>;
  count(input: { where: Record<string, unknown> }): Promise<number>;
};

const statuses: Record<string, string[]> = {
  users: ['ACTIVE', 'INACTIVE', 'LOCKED'],
  tables: ['AVAILABLE', 'OCCUPIED', 'AWAITING_ORDER', 'ORDER_IN_PROGRESS', 'AWAITING_PAYMENT', 'PAID', 'CLEANING', 'RESERVED', 'UNAVAILABLE'],
  reservations: ['RESERVED', 'SEATED', 'CANCELLED', 'NO_SHOW'],
  orders: ['DRAFT', 'SUBMITTED', 'ACCEPTED', 'PREPARING', 'PARTIALLY_READY', 'READY', 'SERVED', 'AWAITING_PAYMENT', 'PAID', 'COMPLETED', 'CANCELLED'],
  tickets: ['NEW', 'EDITED', 'ACCEPTED', 'PREPARING', 'PARTIALLY_READY', 'READY', 'CANCELLED'],
  payments: ['PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED'],
  refunds: ['PENDING', 'APPROVED', 'REJECTED'],
  tasks: ['SCHEDULED', 'AVAILABLE', 'IN_PROGRESS', 'AWAITING_EVIDENCE', 'AWAITING_APPROVAL', 'COMPLETED', 'OVERDUE', 'REJECTED', 'CANCELLED'],
  payroll: ['DRAFT', 'APPROVED', 'PAID'],
  purchases: ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'],
  expenses: ['PENDING', 'APPROVED'],
};

function descriptor(entity: string) {
  if (!Object.hasOwn(models, entity)) throw new ApiError(404, 'Business record type not found', 'RECORD_TYPE_NOT_FOUND');
  const [name, config] = models[entity as keyof typeof models];
  return { query: prisma[name] as unknown as Queryable, config: config as Fields };
}

const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const filters = z.object({
  q: z.string().trim().max(191).optional(),
  branchId: z.string().max(191).optional(),
  status: z.string().max(30).optional(),
  start: date.optional(), end: date.optional(),
  sort: z.string().max(30).optional(), order: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(100).default(25),
});

function requestFilters(entity: string, config: Fields, request: unknown) {
  const filter = filters.parse(request);
  if (filter.sort && !config.columns.includes(filter.sort)) throw new ApiError(400, 'This field cannot be used for sorting', 'INVALID_RECORD_SORT');
  if (filter.start && filter.end && filter.start > filter.end) throw new ApiError(400, 'Choose a valid date range', 'INVALID_DATE_RANGE');
  if (filter.status && !statuses[entity]?.includes(filter.status)) throw new ApiError(400, 'Choose a valid status', 'INVALID_RECORD_STATUS');
  if ((filter.start || filter.end) && !config.date) throw new ApiError(400, 'This record type has no report date', 'INVALID_RECORD_DATE');
  const where: Record<string, unknown> = {};
  if (filter.q) where.OR = [{ id: { equals: filter.q } }, ...config.search.map((field) => ({ [field]: { contains: filter.q } }))];
  if (filter.branchId) {
    if (config.scope === 'category' || config.scope === 'item') where[config.scope] = { shopId: filter.branchId };
    else if (config.scope) where[config.scope] = filter.branchId;
    else if (entity === 'users') where.AND = [{ OR: [{ managerAssignments: { some: { shopId: filter.branchId } } }, { employeeAssignments: { some: { shopId: filter.branchId } } }] }];
    else throw new ApiError(400, 'This record type has no branch filter', 'INVALID_RECORD_BRANCH');
  }
  if (config.status && filter.status) where[config.status] = filter.status;
  if (config.date && (filter.start || filter.end)) where[config.date] = { gte: filter.start, lte: filter.end };
  const primarySort = filter.sort ?? config.date ?? 'id';
  return {
    where, select: Object.fromEntries(config.columns.map((column) => [column, true])),
    orderBy: primarySort === 'id' ? [{ id: filter.order }] : [{ [primarySort]: filter.order }, { id: 'asc' }],
    skip: (filter.page - 1) * filter.limit, take: filter.limit, page: filter.page,
  };
}

explorerRouter.get('/explorer', (_req, res) => {
  ok(res, Object.keys(models).map((id) => {
    const { config } = descriptor(id);
    return { id, title: config.title, columns: config.columns, dated: Boolean(config.date), branchScoped: Boolean(config.scope) || id === 'users', statuses: statuses[id] ?? [] };
  }));
});

explorerRouter.get('/explorer/:entity/export.csv', async (req, res, next) => {
  try {
    const { entity } = routeParams(req);
    const { query, config } = descriptor(entity);
    const { page: _page, ...selection } = requestFilters(entity, config, req.query);
    const records = await query.findMany({ ...selection, skip: 0, take: 2001 });
    if (records.length > 2000) throw new ApiError(422, 'Narrow the filters to export at most 2,000 records', 'EXPORT_TOO_LARGE');
    const rows = [config.columns.join(','), ...records.map((record) => config.columns.map((column) => csvCell(valueOf(record[column]))).join(','))];
    res.setHeader('Cache-Control', 'private, no-store');
    res.attachment(`restaurantos-${entity}.csv`).type('text/csv').send(rows.join('\r\n'));
  } catch (error) { next(error); }
});

explorerRouter.get('/explorer/:entity/:recordId', async (req, res, next) => {
  try {
    const { entity, recordId } = routeParams(req);
    const { query, config } = descriptor(entity);
    const [record] = await query.findMany({ where: { id: recordId }, select: Object.fromEntries(config.columns.map((column) => [column, true])), take: 1 });
    if (!record) throw new ApiError(404, 'Business record not found', 'RECORD_NOT_FOUND');
    const [audit, journal] = await Promise.all([
      config.auditType ? prisma.auditLog.findMany({ where: { resourceType: config.auditType, resourceId: recordId }, orderBy: { createdAt: 'desc' }, take: 15 }) : [],
      prisma.accountingJournal.findMany({ where: { sourceId: recordId }, select: { id: true, kind: true, date: true }, orderBy: { date: 'desc' }, take: 15 }),
    ]);
    ok(res, { record, audit: audit.map(publicAuditEntry), journal });
  } catch (error) { next(error); }
});

explorerRouter.get('/explorer/:entity', async (req, res, next) => {
  try {
    const { entity } = routeParams(req);
    const { query, config } = descriptor(entity);
    const { page, ...selection } = requestFilters(entity, config, req.query);
    const [items, total] = await Promise.all([query.findMany(selection), query.count({ where: selection.where })]);
    ok(res, { items, page, limit: selection.take, total });
  } catch (error) { next(error); }
});

function valueOf(value: unknown) {
  return value instanceof Date ? value.toISOString() : value === null || value === undefined ? '' : String(value);
}
