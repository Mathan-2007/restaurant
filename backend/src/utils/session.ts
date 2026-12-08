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

export const SESSION_LIFETIME_MS = 12 * 60 * 60 * 1000;
const activeUser = { status: 'ACTIVE' as const, archivedAt: null };
const activeSelect = {
  id: true, userId: true, expiresAt: true,
  user: { select: { forcePasswordChange: true, role: { select: { name: true } } } },
} as const;

export function findActiveSession(accessHash: string, mobileOnly = false) {
  return prisma.session.findFirst({
    where: {
      ...(mobileOnly ? { mobileAccessHash: accessHash } : { OR: [{ id: accessHash, mobileAccessHash: null }, { mobileAccessHash: accessHash }] }),
      revokedAt: null, expiresAt: { gt: new Date() }, user: activeUser,
    },
    select: activeSelect,
  });
}

export function newMobileCredentials(now = new Date()) {
  const accessToken = newSessionToken();
  const refreshToken = newSessionToken();
  return { accessToken, refreshToken, accessHash: sessionKey(accessToken)!, id: sessionKey(refreshToken)!, expiresAt: new Date(now.getTime() + SESSION_LIFETIME_MS) };
}

// Only the renewal endpoint accepts the separate, securely stored device credential.
export async function renewMobileAccess(refreshToken: unknown, now = new Date()) {
  const id = sessionKey(refreshToken);
  if (!id) return null;
  const accessToken = newSessionToken(), accessHash = sessionKey(accessToken)!;
  const expiresAt = new Date(now.getTime() + SESSION_LIFETIME_MS);
  const result = await prisma.session.updateMany({
    where: { id, mobileAccessHash: { not: null }, revokedAt: null, user: activeUser },
    data: { mobileAccessHash: accessHash, expiresAt },
  });
  return result.count === 1 ? { accessToken, accessHash, expiresAt } : null;
}

export function sessionTokenFromRequest(req: { cookies?: Record<string, unknown>; headers: Record<string, unknown> }) {
  const cookieToken = req.cookies?.sid;
  if (typeof cookieToken === 'string') return sessionKey(cookieToken);
  const authorization = req.headers.authorization;
  if (typeof authorization === 'string' && authorization.startsWith('Bearer ')) return sessionKey(authorization.slice(7));
  return null;
}
