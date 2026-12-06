import type { RoleName } from '@prisma/client';

export const permissionModules = ['ORDERS', 'TASKS', 'MENU', 'INVENTORY', 'PAYMENTS', 'KITCHEN', 'USERS', 'REPORTS', 'SHOPS', 'OPERATIONS', 'NOTIFICATIONS'] as const;
export const permissionActions = ['VIEW', 'CREATE', 'UPDATE', 'DELETE', 'APPROVE', 'EXPORT'] as const;

export type PermissionModule = (typeof permissionModules)[number];
export type PermissionAction = (typeof permissionActions)[number];

function rolePermissions(entries: Partial<Record<PermissionModule, readonly PermissionAction[]>>) {
  const result: Partial<Record<PermissionModule, Partial<Record<PermissionAction, boolean>>>> = {};
  for (const module of permissionModules) {
    const actions = entries[module] ?? [];
    result[module] = Object.fromEntries(permissionActions.map((action) => [action, actions.includes(action)]));
  }
  return result;
}

export const defaultRolePermissions: Record<RoleName, Partial<Record<PermissionModule, Partial<Record<PermissionAction, boolean>>>>> = {
  ADMIN: rolePermissions(Object.fromEntries(permissionModules.map((module) => [module, permissionActions])) as Partial<Record<PermissionModule, readonly PermissionAction[]>>),
  MANAGER: rolePermissions({
    ORDERS: ['VIEW', 'CREATE', 'UPDATE', 'APPROVE', 'EXPORT'], TASKS: ['VIEW', 'CREATE', 'UPDATE', 'DELETE', 'APPROVE'],
    MENU: ['VIEW', 'CREATE', 'UPDATE', 'DELETE', 'APPROVE'], INVENTORY: ['VIEW', 'CREATE', 'UPDATE', 'DELETE', 'APPROVE', 'EXPORT'],
    PAYMENTS: ['VIEW', 'CREATE', 'UPDATE', 'APPROVE', 'EXPORT'], KITCHEN: ['VIEW', 'CREATE', 'UPDATE', 'APPROVE'],
    USERS: ['VIEW', 'CREATE', 'UPDATE', 'DELETE', 'APPROVE'], REPORTS: ['VIEW', 'CREATE', 'EXPORT'],
    SHOPS: ['VIEW', 'CREATE', 'UPDATE', 'APPROVE'], OPERATIONS: ['VIEW', 'CREATE', 'UPDATE', 'DELETE', 'APPROVE', 'EXPORT'],
    NOTIFICATIONS: ['VIEW', 'CREATE', 'UPDATE', 'DELETE'],
  }),
  CASHIER: rolePermissions({
    ORDERS: ['VIEW', 'CREATE', 'UPDATE'], TASKS: ['VIEW', 'UPDATE'], MENU: ['VIEW'], INVENTORY: ['VIEW'],
    PAYMENTS: ['VIEW', 'CREATE', 'UPDATE', 'APPROVE', 'EXPORT'], KITCHEN: ['VIEW'], USERS: ['VIEW', 'UPDATE'],
    REPORTS: ['VIEW', 'EXPORT'], SHOPS: ['VIEW'], OPERATIONS: ['VIEW', 'CREATE', 'UPDATE'], NOTIFICATIONS: ['VIEW', 'UPDATE'],
  }),
  WAITER: rolePermissions({
    ORDERS: ['VIEW', 'CREATE', 'UPDATE', 'APPROVE'], TASKS: ['VIEW', 'UPDATE'], MENU: ['VIEW'], INVENTORY: ['VIEW', 'CREATE', 'UPDATE'],
    PAYMENTS: ['VIEW', 'CREATE', 'EXPORT'], KITCHEN: ['VIEW'], USERS: ['VIEW', 'UPDATE'], REPORTS: ['VIEW'], SHOPS: ['VIEW'],
    OPERATIONS: ['VIEW', 'CREATE', 'UPDATE'], NOTIFICATIONS: ['VIEW', 'UPDATE'],
  }),
  OUTLET: rolePermissions({
    TASKS: ['VIEW', 'UPDATE'], MENU: ['VIEW'], INVENTORY: ['VIEW'],
    SHOPS: ['VIEW'], NOTIFICATIONS: ['VIEW', 'UPDATE'],
  }),
  KITCHEN_STAFF: rolePermissions({
    ORDERS: ['VIEW', 'UPDATE'], TASKS: ['VIEW', 'UPDATE'], MENU: ['VIEW'], INVENTORY: ['VIEW', 'CREATE', 'UPDATE'],
    PAYMENTS: [], KITCHEN: ['VIEW', 'CREATE', 'UPDATE'], USERS: ['VIEW', 'UPDATE'], REPORTS: [], SHOPS: ['VIEW'],
    OPERATIONS: ['VIEW', 'CREATE', 'UPDATE'], NOTIFICATIONS: ['VIEW', 'UPDATE'],
  }),
};

const allModules = new Set<string>(permissionModules);
const allActions = new Set<string>(permissionActions);

export function isKnownPermission(scope: { module: string; action: string }): scope is { module: PermissionModule; action: PermissionAction } {
  return allModules.has(scope.module) && allActions.has(scope.action);
}

export function defaultPermission(roleName: RoleName, scope: { module: string; action: string }) {
  if (!isKnownPermission(scope)) return false;
  return defaultRolePermissions[roleName]?.[scope.module]?.[scope.action] === true;
}
