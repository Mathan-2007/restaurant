import type { RequestHandler } from 'express';
import type { RoleName } from '@prisma/client';
import { prisma } from '../config/database.js';
import { ApiError } from '../utils/api.js';
import { findActiveSession } from '../utils/session.js';
import { sessionTokenFromRequest } from '../utils/session.js';
import { defaultPermission, isKnownPermission, permissionActions, permissionModules } from '../config/permissions.js';

function authorizeSession(allowPasswordChange: boolean): RequestHandler {
  return async (req, _res, next) => {
    try {
      const id = sessionTokenFromRequest(req);
      if (!id) throw new ApiError(401, 'Authentication required', 'AUTH_REQUIRED');
      const session = await findActiveSession(id, typeof req.cookies?.sid !== 'string' && typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer '));
      if (!session) throw new ApiError(401, 'Session is invalid or expired', 'SESSION_INVALID');
      if (session.user.forcePasswordChange && !allowPasswordChange) throw new ApiError(403, 'Change your password to continue', 'PASSWORD_CHANGE_REQUIRED');
      req.auth = { userId: session.userId, role: session.user.role.name, sessionId: session.id };
      next();
    } catch (error) { next(error); }
  };
}

export const requireAuth = authorizeSession(false);
export const requireAccountSession = authorizeSession(true);

export function requireRole(...roles: RoleName[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) return next(new ApiError(401, 'Authentication required', 'AUTH_REQUIRED'));
    if (req.auth.role !== 'ADMIN' && !roles.includes(req.auth.role)) return next(new ApiError(403, 'Insufficient permissions', 'FORBIDDEN_ROLE'));
    next();
  };
}

function branchPermission(baseUrl: string, route: string, method: string) {
  const segment = baseUrl.split('/').filter(Boolean).at(-1)?.toUpperCase();
  let module = segment === 'EMPLOYEES' ? 'USERS' : segment;
  if (segment === 'OPERATIONS') {
    if (/cashier-sessions|refunds|invoices|payments/.test(route)) module = 'PAYMENTS';
    else if (route.includes('/reports/')) module = 'REPORTS';
    else if (route.includes('/tasks/')) module = 'TASKS';
    else if (/preparation|remaining-food/.test(route)) module = 'INVENTORY';
  }
  if (!permissionModules.some((value) => value === module)) return null;
  const action = /csv|pdf/.test(route) ? 'EXPORT'
    : ['GET', 'HEAD'].includes(method) ? 'VIEW'
      : method === 'DELETE' ? 'DELETE'
        : /approve|reject|remaining-food.*\/review/.test(route) ? 'APPROVE'
          : method === 'POST' && !/status|complete|cleaned|cancel|read|reset-password|close|transfer|availability|adjust|\/photo$|\/stock-check$/.test(route) ? 'CREATE'
            : 'UPDATE';
  return { module: module!, action };
}

export async function allowsBranchPermission(roleName: RoleName, scope: { module: string; action: string }) {
  if (!isKnownPermission(scope)) return false;
  if (roleName === 'ADMIN') return true;
  const rule = await prisma.permission.findUnique({
    where: { roleName_module_action: { roleName, ...scope } },
    select: { allowed: true, enforced: true },
  });
  if (!rule) return defaultPermission(roleName, scope);
  return rule.enforced ? rule.allowed : false;
}

export async function canAccessShop(userId: string, role: RoleName, shopId: string) {
  if (role === 'ADMIN') return true;
  const where = { userId, shopId, shop: { active: true, archivedAt: null } };
  if (role === 'MANAGER') return !!await prisma.managerShopAssignment.findFirst({ where, select: { userId: true } });
  return !!await prisma.employeeShopAssignment.findFirst({ where, select: { userId: true } });
}

export const requireShop: RequestHandler = async (req, _res, next) => {
  try {
    if (!req.auth) throw new ApiError(401, 'Authentication required', 'AUTH_REQUIRED');
    const shopId = req.params.shopId;
    if (typeof shopId !== 'string' || !shopId) throw new ApiError(400, 'shopId is required', 'SHOP_REQUIRED');
    const scope = branchPermission(req.baseUrl, String(req.route?.path ?? ''), req.method);
    const [hasShop, hasPermission] = await Promise.all([
      canAccessShop(req.auth.userId, req.auth.role, shopId),
      scope ? allowsBranchPermission(req.auth.role, scope) : Promise.resolve(true),
    ]);
    if (!hasShop) throw new ApiError(403, 'You cannot access this shop', 'SHOP_FORBIDDEN');
    if (!hasPermission) throw new ApiError(403, 'Permission denied', 'PERMISSION_DENIED');
    // Admins retain historical read access, but cannot operate deleted branches.
    if (req.auth.role === 'ADMIN' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { deletedAt: true } });
      if (shop?.deletedAt) throw new ApiError(409, 'This branch was deleted', 'BRANCH_DELETED');
    }
    next();
  } catch (error) { next(error); }
};

export { permissionModules, permissionActions };
