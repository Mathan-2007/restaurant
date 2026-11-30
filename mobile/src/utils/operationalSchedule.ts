export type OperationalTaskMember = { userId: string; status: string };

export type OperationalTask = {
  id: string;
  title: string;
  status: string;
  scheduledStart: string | Date;
  scheduledEnd: string | Date;
  members?: OperationalTaskMember[];
};

function dateKey(value: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(value);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function tasksForBranchDay<T extends OperationalTask>(tasks: T[], timeZone: string, now: Date) {
  return tasksForBranchDate(tasks, timeZone, dateKey(now, timeZone));
}

export function tasksForBranchDate<T extends OperationalTask>(tasks: T[], timeZone: string, day: string) {
  return tasks
    .filter((task) => {
      const start = new Date(task.scheduledStart);
      const end = new Date(task.scheduledEnd);
      if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) return false;
      // Treat the end as exclusive so a task ending exactly at midnight belongs to the day it ended.
      const lastOccupiedInstant = new Date(end.getTime() - 1);
      return dateKey(start, timeZone) <= day && dateKey(lastOccupiedInstant, timeZone) >= day;
    })
    .sort((left, right) => new Date(left.scheduledStart).getTime() - new Date(right.scheduledStart).getTime());
}

export type OperationalTaskTiming = 'COMPLETED' | 'CANCELLED' | 'OVERDUE' | 'FUTURE' | 'ONGOING';

export function taskTiming(task: OperationalTask, userId: string | undefined, now: Date): OperationalTaskTiming {
  const memberStatus = task.members?.find((member) => member.userId === userId)?.status;
  if (memberStatus === 'COMPLETED' || task.status === 'COMPLETED') return 'COMPLETED';
  if (['CANCELLED', 'REJECTED'].includes(memberStatus ?? '') || task.status === 'CANCELLED') return 'CANCELLED';
  const start = new Date(task.scheduledStart).getTime();
  const end = new Date(task.scheduledEnd).getTime();
  if (task.status === 'OVERDUE' || now.getTime() >= end) return 'OVERDUE';
  if (now.getTime() < start) return 'FUTURE';
  return 'ONGOING';
}
