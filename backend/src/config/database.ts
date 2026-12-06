import { PrismaClient } from '@prisma/client';
import { logger } from './logger.js';

// Opt-in diagnostics: never log SQL parameters, credentials, or row contents.
const configuredThreshold = Number(process.env.DB_SLOW_QUERY_MS ?? 0);
const slowQueryMs = Number.isFinite(configuredThreshold) && configuredThreshold >= 100 ? configuredThreshold : 0;
export const prisma = new PrismaClient({
  transactionOptions: { maxWait: 10000, timeout: 30000 },
  log: [
    { level: 'warn', emit: 'stdout' },
    { level: 'error', emit: 'stdout' },
    ...(slowQueryMs ? [{ level: 'query' as const, emit: 'event' as const }] : []),
  ],
});

if (slowQueryMs) {
  let windowStart = 0, logged = 0;
  prisma.$on('query', (event) => {
    if (event.duration < slowQueryMs) return;
    const now = Date.now();
    if (now - windowStart >= 60000) { windowStart = now; logged = 0; }
    if (logged++ >= 20) return;
    logger.warn({ durationMs: event.duration }, 'Slow database query');
  });
}
