import { Prisma, type AuditLog } from '@prisma/client';

export function isSecretField(key: string) {
  const normalized = key.toLowerCase().replace(/[^a-z]/g, '');
  return normalized === 'cookie' || normalized === 'authorization' || normalized === 'sid' ||
    normalized === 'sessionid' || normalized === 'databaseurl' || normalized === 'apikey' ||
    ['password', 'secret', 'token', 'credential'].some((part) => normalized.includes(part));
}

export function sanitizeAuditValue(value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull | undefined {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.JsonNull;
  return JSON.parse(JSON.stringify(value, (key, item) => isSecretField(key) ? undefined : item));
}

export function publicAuditEntry<T extends AuditLog>(entry: T) {
  return {
    ...entry,
    resourceId: entry.resourceType === 'session' ? '[redacted]' : entry.resourceId,
    beforeJson: entry.beforeJson === null ? null : sanitizeAuditValue(entry.beforeJson),
    afterJson: entry.afterJson === null ? null : sanitizeAuditValue(entry.afterJson),
    changedFields: entry.changedFields === null ? null : sanitizeAuditValue(entry.changedFields),
  };
}
