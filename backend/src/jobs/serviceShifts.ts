import { Prisma } from '@prisma/client';
import { prisma } from '../config/database.js';
import { logger } from '../config/logger.js';

const activeStatuses = ['SCHEDULED', 'AVAILABLE', 'IN_PROGRESS', 'OVERDUE'] as const;

// Service shifts describe a window of work, not a one-time checklist.
// End the actual assignment as well as the dashboard's time-based display.
export async function completeEndedServiceShifts(now = new Date()) {
  const due = await prisma.taskAssignment.findMany({
    where: { operationalType: 'SERVICE_SHIFT', status: { in: [...activeStatuses] }, scheduledEnd: { lte: now } },
    select: { id: true, shopId: true }, orderBy: { scheduledEnd: 'asc' }, take: 100,
  });
  let completed = 0;
  for (const { id, shopId } of due) {
    try {
      completed += await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM TaskAssignment WHERE id = ${id} AND shopId = ${shopId} FOR UPDATE`;
        const task = await tx.taskAssignment.findFirst({
          where: { id, shopId, operationalType: 'SERVICE_SHIFT', status: { in: [...activeStatuses] }, scheduledEnd: { lte: now } },
          include: { members: true },
        });
        if (!task) return 0;
        const endingMembers = task.members.filter(member => activeStatuses.some(status => status === member.status));
        if (endingMembers.length) {
          await tx.taskAssignmentMember.updateMany({ where: { id: { in: endingMembers.map(member => member.id) } }, data: { status: 'COMPLETED' } });
          await tx.taskCompletionRecord.createMany({ data: endingMembers.map(({ userId }) => ({ assignmentId: id, shopId, userId, completedAt: task.scheduledEnd })) });
        }
        const anyCompleted = endingMembers.length > 0 || task.members.some(member => member.status === 'COMPLETED');
        const status = !anyCompleted ? 'CANCELLED' : task.approvalRequired ? 'AWAITING_APPROVAL' : 'COMPLETED';
        await tx.taskAssignment.update({ where: { id }, data: { status, completedAt: status === 'COMPLETED' ? task.scheduledEnd : null } });
        await tx.auditLog.create({ data: { shopId, module: 'TASKS', action: 'SERVICE_SHIFT_ENDED', resourceType: 'task', resourceId: id, afterJson: { status, automatic: true } } });
        await tx.outboxEvent.create({ data: { type: 'task.updated', payload: { shopId, taskId: id } } });
        return 1;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    } catch (error) {
      logger.error({ taskId: id, error }, 'Could not close ended service shift');
    }
  }
  return completed;
}
