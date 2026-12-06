import { ApiError } from '../../utils/api.js';

type UpcomingTask = {
  status: string;
  scheduledStart: Date;
  scheduledEnd: Date;
  actualStart?: Date | null;
  photoEvidence: readonly unknown[];
  members: readonly { status: string }[];
  checklists: readonly { responses: readonly unknown[] }[];
};

export function assertUpcomingTaskMutable(task: UpcomingTask, now: Date) {
  const unstarted = ['SCHEDULED', 'AVAILABLE'];
  if (!unstarted.includes(task.status) || task.scheduledStart <= now ||
      task.scheduledEnd <= task.scheduledStart || task.actualStart ||
      task.photoEvidence.length ||
      task.members.some(member => !unstarted.includes(member.status)) ||
      task.checklists.some(item => item.responses.length > 0)) {
    throw new ApiError(409, 'Only upcoming tasks without recorded work can be changed', 'TASK_EDIT_STATE');
  }
}
