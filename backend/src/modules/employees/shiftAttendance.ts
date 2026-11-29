import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { z } from 'zod';
import { ApiError } from '../../utils/api.js';

const hour = 60 * 60 * 1000;
const day = 24 * hour;
const earlyCheckIn = hour / 2;
const dateInput = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

export const punchSchema = z.object({ action: z.enum(['CHECK_IN', 'CHECK_OUT']) });
export const attendanceCorrectionSchema = z.object({ checkedInAt: dateInput.nullable(), checkedOutAt: dateInput.nullable(), reason: z.string().trim().min(3).max(180) });
const shiftRangeSchema = z.object({ start: dateInput.optional(), end: dateInput.optional() });

export const attendanceSelection = { select: { checkedInAt: true, checkedOutAt: true, updatedAt: true } } satisfies Prisma.Shift$attendanceArgs;
export const attendanceTransaction = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted };
type Punches = { checkedInAt: Date | null; checkedOutAt: Date | null };

export function shiftRange(query: unknown, now: Date, personal: boolean) {
  const input = shiftRangeSchema.parse(query);
  const start = input.start ?? (personal ? new Date(now.getTime() - 7 * day) : new Date(now).setUTCHours(0, 0, 0, 0));
  const end = input.end ?? new Date(now.getTime() + 7 * day);
  const startDate = new Date(start);
  if (end <= startDate || end.getTime() - startDate.getTime() > 93 * day) throw new ApiError(400, 'Choose a shift date range of at most 93 days', 'SHIFT_DATE_RANGE');
  return { start: startDate, end };
}

export async function lockScheduledShift(tx: Prisma.TransactionClient, shopId: string, shiftId: string, userId?: string) {
  const where = { id: shiftId, shopId, userId };
  const owner = await tx.shift.findFirst({ where, select: { userId: true } });
  if (!owner) throw new ApiError(404, 'Shift not found', 'SHIFT_NOT_FOUND');
  await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${owner.userId} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM Shift WHERE id = ${shiftId} AND shopId = ${shopId} FOR UPDATE`;
  const shift = await tx.shift.findFirst({ where, include: { attendance: attendanceSelection } });
  if (!shift) throw new ApiError(404, 'Shift not found', 'SHIFT_NOT_FOUND');
  return shift;
}

type AttendanceShift = Awaited<ReturnType<typeof lockScheduledShift>>;

export function earliestPunch(startsAt: Date) {
  return new Date(startsAt.getTime() - earlyCheckIn);
}

function auditSnapshot(attendance: Punches | null) {
  return { checkedInAt: attendance?.checkedInAt?.toISOString() ?? null, checkedOutAt: attendance?.checkedOutAt?.toISOString() ?? null };
}

export async function recordAttendance(tx: Prisma.TransactionClient, req: Request, shift: AttendanceShift, data: Punches, action: string, reason?: string) {
  const now = new Date();
  if ((data.checkedInAt && data.checkedInAt > now) || (data.checkedOutAt && data.checkedOutAt > now)) throw new ApiError(400, 'Attendance times must be in the past', 'ATTENDANCE_FUTURE');
  if (data.checkedOutAt && (!data.checkedInAt || data.checkedOutAt <= data.checkedInAt)) throw new ApiError(400, 'Check-out must be after check-in', 'ATTENDANCE_TIME_RANGE');
  if (data.checkedInAt) {
    const overlapping = await tx.shift.findFirst({
      where: { id: { not: shift.id }, userId: shift.userId, attendance: { is: {
        checkedInAt: data.checkedOutAt ? { lt: data.checkedOutAt } : { not: null },
        OR: [{ checkedOutAt: null }, { checkedOutAt: { gt: data.checkedInAt } }],
      } } },
      select: { id: true },
    });
    if (overlapping) throw new ApiError(409, 'This worker has overlapping recorded attendance', 'ATTENDANCE_OVERLAP');
  }
  const attendance = await tx.shiftAttendance.upsert({ where: { shiftId: shift.id }, create: { shiftId: shift.id, ...data }, update: data });
  await tx.auditLog.create({ data: {
    shopId: shift.shopId, actorId: req.auth!.userId, action, module: 'USERS', resourceType: 'shift_attendance', resourceId: shift.id,
    requestId: String(req.headers['x-request-id']), reason, beforeJson: auditSnapshot(shift.attendance), afterJson: auditSnapshot(attendance),
  } });
  await tx.outboxEvent.create({ data: { type: 'attendance.updated', payload: { shopId: shift.shopId } } });
  return attendance;
}

export async function punchShift(tx: Prisma.TransactionClient, req: Request, shift: AttendanceShift, action: z.infer<typeof punchSchema>['action']) {
  const now = new Date();
  const { attendance } = shift;
  if (action === 'CHECK_IN') {
    if (attendance?.checkedInAt) return attendance;
    if (now < earliestPunch(shift.startsAt) || now >= shift.endsAt) throw new ApiError(409, 'Check in from 30 minutes before a shift starts until its scheduled end', 'ATTENDANCE_CHECK_IN_WINDOW');
    return recordAttendance(tx, req, shift, { checkedInAt: now, checkedOutAt: null }, 'SHIFT_CHECKED_IN');
  }
  if (!attendance?.checkedInAt) throw new ApiError(409, 'Check in before checking out', 'ATTENDANCE_NOT_CHECKED_IN');
  if (attendance.checkedOutAt) return attendance;
  return recordAttendance(tx, req, shift, { checkedInAt: attendance.checkedInAt, checkedOutAt: now }, 'SHIFT_CHECKED_OUT');
}
