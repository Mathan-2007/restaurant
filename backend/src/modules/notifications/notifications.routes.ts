import { routeParams } from '../../utils/routeParams.js';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { canAccessShop, requireAuth, requireRole, requireShop } from '../../middleware/auth.js';
import { ApiError, ok } from '../../utils/api.js';

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

const visibility = (shopId: string, userId: string) => ({ shopId, OR: [{ userId: null }, { userId }] });
const unreadBy = (userId: string) => ({ receipts: { none: { userId } } });

notificationsRouter.get('/:shopId', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const { page, limit, unread: unreadOnly, type } = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(50).default(20), unread: z.enum(['true', 'false']).optional(), type: z.string().max(80).optional() }).parse(req.query);
    const userId = req.auth!.userId;
    const visible = visibility(params.shopId, userId);
    const where = { ...visible, type, ...(unreadOnly === 'true' ? unreadBy(userId) : {}) };
    const [rows, total, unread] = await Promise.all([
      prisma.notification.findMany({ where, include: { receipts: { where: { userId }, select: { readAt: true } } }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
      prisma.notification.count({ where }),
      prisma.notification.count({ where: { ...visible, ...unreadBy(userId) } }),
    ]);
    const items = rows.map(({ receipts, ...row }) => ({ ...row, read: receipts.length > 0, readAt: receipts[0]?.readAt ?? null }));
    ok(res, { items, unread, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { next(error); }
});

notificationsRouter.post('/:shopId/:notificationId/read', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const userId = req.auth!.userId;
    const notification = await prisma.notification.findFirst({ where: { id: params.notificationId, ...visibility(params.shopId, userId) }, select: { id: true } });
    if (!notification) throw new ApiError(404, 'Notification not found', 'NOTIFICATION_NOT_FOUND');
    await prisma.notificationReceipt.createMany({ data: [{ notificationId: notification.id, userId }], skipDuplicates: true });
    ok(res, { id: notification.id, read: true });
  } catch (error) { next(error); }
});

notificationsRouter.post('/:shopId/read-all', requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const userId = req.auth!.userId;
    const shopId = params.shopId;
    const updated = await prisma.$executeRaw`INSERT IGNORE INTO NotificationReceipt (notificationId, userId)
      SELECT id, ${userId} FROM Notification WHERE shopId = ${shopId} AND (userId IS NULL OR userId = ${userId})`;
    ok(res, { updated });
  } catch (error) { next(error); }
});

notificationsRouter.post('/:shopId', requireRole('MANAGER'), requireShop, async (req, res, next) => {
  try {
    const params = routeParams(req);
    const shopId = params.shopId;
    const input = z.object({ type: z.string().min(1).max(80), title: z.string().min(1).max(160), body: z.string().min(1).max(1000), userId: z.string().optional(), deepLink: z.string().max(191).regex(/^\/[a-z0-9/_-]*$/i).optional() }).parse(req.body);
    if (input.userId) {
      const target = await prisma.user.findFirst({ where: { id: input.userId, status: 'ACTIVE', archivedAt: null }, select: { id: true, role: { select: { name: true } } } });
      if (!target || !await canAccessShop(target.id, target.role.name, shopId)) throw new ApiError(400, 'Recipient is not assigned to this branch', 'NOTIFICATION_RECIPIENT');
    }
    const notification = await prisma.$transaction(async (tx) => {
      const value = await tx.notification.create({ data: { shopId, ...input } });
      await tx.outboxEvent.create({ data: { type: 'notification.created', payload: { shopId, ...(input.userId ? { userId: input.userId } : {}) } } });
      return value;
    });
    ok(res, notification, 201);
  } catch (error) { next(error); }
});
