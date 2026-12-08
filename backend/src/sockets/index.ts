import { prisma } from '../config/database.js';
import type { Server, Socket } from 'socket.io';
import type { RoleName } from '@prisma/client';
import { allowsBranchPermission, canAccessShop } from '../middleware/auth.js';
import { findActiveSession, sessionKey } from '../utils/session.js';

async function authorize(socket: Socket, shopId?: string) {
  const session = await findActiveSession(socket.data.sessionId, socket.data.mobileOnly === true);
  if (!session || session.user.forcePasswordChange) {
    socket.emit('auth:revoked');
    socket.disconnect(true);
    return null;
  }
  if (shopId && !await canAccessShop(session.userId, session.user.role.name, shopId)) {
    await socket.leave(`shop:${shopId}`);
    socket.data.shopIds?.delete(shopId);
    if (socket.data.shopId === shopId) socket.data.shopId = undefined;
    socket.emit('shop:revoked', { shopId });
    return null;
  }
  return session;
}

export function initializeSockets(io: Server) {
  io.use(async (socket, next) => {
    try {
      const cookie = socket.handshake.headers.cookie ?? '';
      const bearer = socket.handshake.auth?.token;
      const authorization = socket.handshake.headers.authorization;
      const bearerHeader = typeof authorization === 'string' && authorization.startsWith('Bearer ') ? authorization.slice(7) : undefined;
      const rawToken = typeof bearer === 'string' ? bearer : bearerHeader;
      const token = rawToken ?? cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith('sid='))?.slice(4);
      const key = sessionKey(token);
      const session = key && await findActiveSession(key, typeof rawToken === 'string');
      if (!session || session.user.forcePasswordChange) return next(new Error('Unauthorized'));
      socket.data.sessionId = key;
      socket.data.mobileOnly = typeof rawToken === 'string';
      next();
    } catch { next(new Error('Unauthorized')); }
  });

  io.on('connection', (socket) => {
    socket.data.shopIds = new Set<string>();
    let checking = false;
    const check = setInterval(() => {
      if (checking) return;
      checking = true;
      void (async () => {
        const session = await authorize(socket);
        if (!session || !socket.connected) return;
        const shopIds = [...socket.data.shopIds] as string[];
        if (!shopIds.length || session.user.role.name === 'ADMIN') return;
        const where = { userId: session.userId, shopId: { in: shopIds }, shop: { active: true, archivedAt: null } };
        const allowed = session.user.role.name === 'MANAGER'
          ? await prisma.managerShopAssignment.findMany({ where, select: { shopId: true } })
          : await prisma.employeeShopAssignment.findMany({ where, select: { shopId: true } });
        const authorized = new Set(allowed.map(row => row.shopId));
        for (const shopId of shopIds) if (!authorized.has(shopId) && socket.data.shopIds.has(shopId)) {
          await socket.leave(`shop:${shopId}`); socket.data.shopIds.delete(shopId);
          if (socket.data.shopId === shopId) socket.data.shopId = undefined;
          socket.emit('shop:revoked', { shopId });
        }
      })().catch(() => socket.disconnect(true)).finally(() => { checking = false; });
    }, 15000);
    check.unref();
    socket.on('disconnect', () => clearInterval(check));
    socket.on('shop.subscribe', async (payload: unknown, reply: unknown) => {
      const acknowledge = typeof reply === 'function' ? reply : () => {};
      try {
        const requested = payload as { shopId?: unknown; multi?: unknown } | null;
        const shopId = requested?.shopId;
        if (typeof shopId !== 'string' || !shopId || shopId.length > 191 || !await authorize(socket, shopId) || !socket.connected) return acknowledge({ ok: false });
        // Preserve single-room subscriptions for existing screens. Only managers' multi-room dashboards opt in.
        if (requested?.multi !== true) {
          for (const id of socket.data.shopIds as Set<string>) if (id !== shopId) {
            await socket.leave(`shop:${id}`); socket.data.shopIds.delete(id);
          }
        } else if (socket.data.shopIds.size >= 100 && !socket.data.shopIds.has(shopId)) return acknowledge({ ok: false });
        await socket.join(`shop:${shopId}`);
        socket.data.shopId = shopId;
        socket.data.shopIds.add(shopId);
        acknowledge({ ok: true });
      } catch { acknowledge({ ok: false }); }
    });
  });
}

const eventModules: Record<string, string> = {
  order: 'ORDERS', payment: 'PAYMENTS', kitchen: 'KITCHEN', inventory: 'INVENTORY', task: 'TASKS',
  notification: 'NOTIFICATIONS', shop: 'SHOPS', table: 'SHOPS', menu: 'MENU',
};

export async function publishShopEvent(io: Server, name: string, eventId: string, payload: { shopId?: string; userId?: string }) {
  const { shopId, userId } = payload;
  if (!shopId) return;
  const module = eventModules[name.split('.')[0]];
  const decisions = new Map<RoleName, Promise<boolean>>();
  const clients = io.of('/').adapter.rooms.get(`shop:${shopId}`) ?? [];
  await Promise.all([...clients].map(async (id) => {
    const socket = io.of('/').sockets.get(id);
    if (!socket) return;
    const session = await authorize(socket, shopId);
    if (!session || (userId && session.userId !== userId)) return;
    if (name.startsWith('payment.') && !['ADMIN', 'MANAGER', 'CASHIER', 'WAITER'].includes(session.user.role.name)) return;
    const role = session.user.role.name;
    if (module) {
      if (!decisions.has(role)) decisions.set(role, allowsBranchPermission(role, { module, action: 'VIEW' }));
      if (!(await decisions.get(role))) return;
    }
    socket.emit(name, { shopId, eventId });
  }));
}
