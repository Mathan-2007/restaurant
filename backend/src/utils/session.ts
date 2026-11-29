import { createHash, randomBytes } from 'node:crypto';
import { prisma } from '../config/database.js';

const tokenFormat = /^[A-Za-z0-9_-]{43}$/;

export function newSessionToken() {
  return randomBytes(32).toString('base64url');
}

export function sessionKey(token: unknown) {
  if (typeof token !== 'string' || !tokenFormat.test(token)) return null;
  return createHash('sha256').update(token).digest('hex');
}

export function findActiveSession(id: string) {
  return prisma.session.findFirst({
    where: { id, revokedAt: null, expiresAt: { gt: new Date() }, user: { status: 'ACTIVE', archivedAt: null } },
    select: {
      id: true, userId: true, expiresAt: true,
      user: { select: { forcePasswordChange: true, role: { select: { name: true } } } },
    },
  });
}

export function sessionTokenFromRequest(req: { cookies?: Record<string, unknown>; headers: Record<string, unknown> }) {
  const cookieToken = req.cookies?.sid;
  if (typeof cookieToken === 'string') return sessionKey(cookieToken);
  const authorization = req.headers.authorization;
  if (typeof authorization === 'string' && authorization.startsWith('Bearer ')) return sessionKey(authorization.slice(7));
  return null;
}
