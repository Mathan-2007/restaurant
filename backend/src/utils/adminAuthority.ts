import { ApiError } from './api.js';
import type { Prisma } from '@prisma/client';
export const OWNER_EMAIL = 'mathan007.2007@gmail.com';
type Identity = { email: string; googleSubject?: string | null; googleEmailVerified?: boolean; role: { name: string } };
export function isProtectedOwner(user: Pick<Identity, 'email'>) { return user.email.toLowerCase() === OWNER_EMAIL; }
export function isSuperAdmin(user: Identity) { return isProtectedOwner(user) && user.role.name === 'ADMIN' && !!user.googleSubject && user.googleEmailVerified === true; }
export async function requireAdminAuthority(tx: Prisma.TransactionClient, actorId: string, target?: {email?: string; role: { name: string }}, desiredRole?: string) {
  if (target?.email?.toLowerCase() === OWNER_EMAIL) throw new ApiError(403, 'The Super Admin account is protected', 'OWNER_PROTECTED');
  if (target?.role.name !== 'ADMIN' && desiredRole !== 'ADMIN') return;
  const actor = await tx.user.findUnique({ where: { id: actorId }, select: { email: true, googleSubject: true, googleEmailVerified: true, role: { select: { name: true } }, status:true, archivedAt:true } });
  if (!actor || actor.status !== 'ACTIVE' || actor.archivedAt || !isSuperAdmin(actor)) throw new ApiError(403, 'Only Super Admin can manage administrators', 'SUPER_ADMIN_REQUIRED');
}
