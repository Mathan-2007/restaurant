import { describe, expect, it } from 'vitest';
import { assertUpcomingTaskMutable } from '../src/modules/tasks/taskEditPolicy.js';

describe('manager upcoming task edit and removal policy', () => {
  const now = new Date('2026-12-06T06:00:00Z');
  const task = { status: 'SCHEDULED', scheduledStart: new Date('2026-12-06T07:00:00Z'), scheduledEnd: new Date('2026-12-06T08:00:00Z'), actualStart: null, photoEvidence: [], members: [{status:'SCHEDULED'}], checklists: [{responses:[]}] };
  it('allows a future unstarted task', () => expect(() => assertUpcomingTaskMutable(task, now)).not.toThrow());
  it('rejects the exact start instant and every later instant', () => {
    expect(() => assertUpcomingTaskMutable(task, task.scheduledStart)).toThrow('Only upcoming');
    expect(() => assertUpcomingTaskMutable(task, task.scheduledEnd)).toThrow('Only upcoming');
  });
  it('rejects completed, active, cancelled, overdue and review tasks', () => {
    for (const status of ['COMPLETED','IN_PROGRESS','CANCELLED','OVERDUE','AWAITING_APPROVAL']) expect(() => assertUpcomingTaskMutable({...task,status},now)).toThrow('Only upcoming');
  });
  it('rejects any recorded work even if scheduled in the future', () => {
    for (const change of [{actualStart:now},{photoEvidence:[{}]},{members:[{status:'COMPLETED'}]},{checklists:[{responses:[{}]}]}]) expect(() => assertUpcomingTaskMutable({...task,...change},now)).toThrow('Only upcoming');
  });
  it('allows available tasks and rejects invalid time windows', () => {
    expect(() => assertUpcomingTaskMutable({...task,status:'AVAILABLE'},now)).not.toThrow();
    expect(() => assertUpcomingTaskMutable({...task,scheduledEnd:task.scheduledStart},now)).toThrow('Only upcoming');
  });
});
