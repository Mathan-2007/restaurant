import { Prisma, type RoleName } from '@prisma/client';
import { ApiError } from './api.js';

export const safeUserFields = {
  id: true, email: true, fullName: true, phone: true, status: true, archivedAt: true,
  forcePasswordChange: true, roleId: true, role: { select: { name: true } }, createdAt: true, updatedAt: true,
} satisfies Prisma.UserSelect;

export type UserAssignments = {
  role: { name: RoleName };
  managerAssignments: { shopId: string }[];
  employeeAssignments: { shopId: string }[];
};

export function assignedShopIds(user: UserAssignments) {
  return (user.role.name === 'MANAGER' ? user.managerAssignments : user.employeeAssignments).map(({ shopId }) => shopId);
}

export async function validateUserShops(tx: Prisma.TransactionClient, role: RoleName, shopIds: string[], allowUnassigned = false) {
  if (new Set(shopIds).size !== shopIds.length) throw new ApiError(400, 'Duplicate branch assignment', 'INVALID_BRANCH_ASSIGNMENT');
  if (role === 'ADMIN' && shopIds.length) throw new ApiError(400, 'Administrators have global branch access', 'INVALID_BRANCH_ASSIGNMENT');
  if (role !== 'ADMIN' && role !== 'MANAGER' && shopIds.length !== 1 && !(allowUnassigned && shopIds.length === 0)) {
    throw new ApiError(400, 'Operational employees require exactly one branch', 'INVALID_BRANCH_ASSIGNMENT');
  }
  if (shopIds.length) {
    // Serialize branch assignment with logical deletion when called in a transaction.
    const available = await tx.$queryRaw<{id: string}[]>`SELECT id FROM Shop WHERE id IN (${Prisma.join(shopIds)}) AND active = true AND archivedAt IS NULL AND deletedAt IS NULL FOR UPDATE`;
    if (available.length !== shopIds.length) throw new ApiError(400, 'One or more branches are unavailable', 'INVALID_BRANCH');
  }
}

export async function replaceUserShops(tx: Prisma.TransactionClient, userId: string, role: RoleName, shopIds: string[]) {
  await tx.employeeShopAssignment.deleteMany({ where: { userId } });
  await tx.managerShopAssignment.deleteMany({ where: { userId } });
  const data = shopIds.map((shopId) => ({ userId, shopId }));
  if (!data.length) return;
  if (role === 'MANAGER') await tx.managerShopAssignment.createMany({ data });
  else if (role !== 'ADMIN') await tx.employeeShopAssignment.createMany({ data });
}
