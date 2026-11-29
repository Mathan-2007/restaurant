import type { Prisma } from '@prisma/client';
import { ApiError } from '../../utils/api.js';

export function salesPeriod(startInput: unknown, endInput: unknown) {
  const end = typeof endInput === 'string' ? new Date(endInput) : new Date();
  const start = typeof startInput === 'string' ? new Date(startInput) : new Date(new Date().setHours(0, 0, 0, 0));
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end < start) {
    throw new ApiError(400, 'Enter a valid date range', 'INVALID_DATE_RANGE');
  }
  return { gte: start, lte: end } as const;
}

export function recognizedSales(shopId: string, period: ReturnType<typeof salesPeriod>): Prisma.OrderWhereInput {
  return { shopId, recognizedAt: period };
}
