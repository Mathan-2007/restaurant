import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { ApiError } from './api.js';

export const money = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/);
export const positiveMoney = money.refine((value) => new Prisma.Decimal(value).gt(0), 'Amount must be positive');
export const stockQuantity = z.string().regex(/^\d{1,9}(\.\d{1,3})?$/).refine((value) => new Prisma.Decimal(value).gt(0), 'Quantity must be positive');
export const tenderMethod = z.enum(['CASH', 'UPI', 'CARD', 'OTHER']);
export const collectedStatuses = ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] as const;

export function requestKey(value: unknown) {
  const key = z.string().regex(/^[a-zA-Z0-9._:-]{8,120}$/).safeParse(value);
  if (!key.success) throw new ApiError(400, 'A valid Idempotency-Key header is required', 'IDEMPOTENCY_REQUIRED');
  return key.data;
}

export function fingerprint(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export async function lockCashier(tx: Prisma.TransactionClient, cashierId: string) {
  await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${cashierId} FOR UPDATE`;
}
