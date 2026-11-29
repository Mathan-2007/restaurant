type Worker = 'recurringTasks' | 'printQueue' | 'liveEvents';
type WorkerState = { lastStartedAt: string | null; lastSucceededAt: string | null; lastFailedAt: string | null; consecutiveFailures: number };

const workerStatus = new Map<Worker, WorkerState>();
const initial = { lastStartedAt: null, lastSucceededAt: null, lastFailedAt: null, consecutiveFailures: 0 };

export async function runTrackedWorker<T>(name: Worker, run: () => Promise<T>) {
  const state = { ...(workerStatus.get(name) ?? initial), lastStartedAt: new Date().toISOString() };
  workerStatus.set(name, state);
  try {
    const result = await run();
    state.lastSucceededAt = new Date().toISOString();
    state.consecutiveFailures = 0;
    return result;
  } catch (error) {
    state.lastFailedAt = new Date().toISOString();
    state.consecutiveFailures += 1;
    throw error;
  }
}

export function processWorkerHealth() {
  return Object.fromEntries((['recurringTasks', 'printQueue', 'liveEvents'] as const)
    .map((name) => [name, workerStatus.get(name) ?? initial]));
}
