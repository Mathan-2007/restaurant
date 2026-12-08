import { prisma } from '../config/database.js';
import { logger } from '../config/logger.js';

function daysBetweenOccurrences(recurrence: string, rule: string | null) {
  if (recurrence === 'DAILY') return 1;
  if (recurrence === 'WEEKLY') return 7;
  if (recurrence === 'CUSTOM' && rule?.startsWith('EVERY_DAYS:')) {
    const days = Number(rule.slice('EVERY_DAYS:'.length));
    if (Number.isInteger(days) && days >= 1 && days <= 365) return days;
  }
  return null;
}

function wallClock(date: Date, formatter: Intl.DateTimeFormat) {
  const values = Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(values.year, values.month - 1, values.day, values.hour, values.minute, values.second, date.getUTCMilliseconds());
}

export function nextOccurrence(date: Date, days: number, timezone: string) {
  const format = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' });
  const civil = wallClock(date, format) + days * 86400000;
  const guess = date.getTime() + days * 86400000;
  return new Date(guess + civil - wallClock(new Date(guess), format));
}

export async function generateRecurringTasks(now = new Date()) {
  const schedules = await prisma.taskSchedule.findMany({
    where: { active: true, template: { active: true }, OR: [{ nextOccurrenceAt: { lte: now } }, { nextOccurrenceAt: null, startsAt: { lte: now } }] },
    select: { id: true, shopId:true },
    take: 100,
    orderBy: [{ nextOccurrenceAt: 'asc' }, { startsAt: 'asc' }],
  });
  let generated = 0;
  for (const { id,shopId } of schedules) {
    try {
      generated += await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM Shop WHERE id = ${shopId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM TaskSchedule WHERE id = ${id} FOR UPDATE`;
        const schedule = await tx.taskSchedule.findUnique({ where: { id }, include: { template: { include: { checklists: true } } } });
        if (!schedule?.active || !schedule.template.active || !Array.isArray(schedule.memberIds)) return 0;
        const shop = await tx.shop.findFirst({ where: { id: schedule.shopId, active: true }, select: { timezone: true } });
        if (!shop) return 0;
        const requestedMembers = schedule.memberIds.filter((value): value is string => typeof value === 'string');
        const members = await tx.employeeShopAssignment.findMany({ where: { shopId: schedule.shopId, userId: { in: requestedMembers }, user: { status: 'ACTIVE', archivedAt: null } }, select: { userId: true } });
        if (!members.length) return 0;
        const interval = daysBetweenOccurrences(schedule.template.recurrence, schedule.recurrenceRule);
        if (!interval && schedule.template.recurrence !== 'NONE') return 0;
        const duration = schedule.endsAt.getTime() - schedule.startsAt.getTime();
        let start = schedule.nextOccurrenceAt ?? schedule.startsAt;
        let count = 0;

        for (let scanned = 0; start <= now && scanned < 10; scanned++) {
          const key = `${id}:${start.toISOString()}`;
          if (!await tx.taskAssignment.findUnique({ where: { occurrenceKey: key }, select: { id: true } })) {
            const created = await tx.taskAssignment.create({ data: {
              shopId: schedule.shopId, title: schedule.template.title, description: schedule.template.description, operationalType: schedule.template.operationalType,
              scheduledStart: start, scheduledEnd: new Date(start.getTime() + duration), occurrenceKey: key,
              photoAllowed: schedule.template.photoAllowed || schedule.template.photoRequired, photoRequired: schedule.template.photoRequired, requiredPhotoCount: Math.max(schedule.template.photoRequired ? 1 : 0, schedule.template.requiredPhotoCount),
              approvalRequired: schedule.template.approvalRequired,
              completionMode: members.length > 1 ? 'COLLABORATIVE' : 'INDIVIDUAL',
              members: { create: members },
              checklists: { create: schedule.template.checklists.map(({ label, isRequired, sortOrder }) => ({ label, isRequired, sortOrder })) },
            } });
            if(created.scheduledEnd > now) await tx.outboxEvent.create({data:{type:'push.task.assigned',payload:{shopId:schedule.shopId,taskId:created.id}}});
            count++;
          }
          if (!interval) {
            await tx.taskSchedule.update({ where: { id }, data: { active: false, nextOccurrenceAt: null, lastGeneratedAt: now } });
            return count;
          }
          start = nextOccurrence(start, interval, shop.timezone);
        }
        await tx.taskSchedule.update({ where: { id }, data: { nextOccurrenceAt: start, lastGeneratedAt: now } });
        return count;
      });
    } catch (error) {
      logger.error({ scheduleId: id, error }, 'Could not generate scheduled task');
    }
  }
  return generated;
}
