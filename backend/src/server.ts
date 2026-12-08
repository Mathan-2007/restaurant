import { enqueuePush, processPushQueue } from './jobs/pushNotifications.js';
import http from 'node:http';
import { Server as SocketServer } from 'socket.io';
import { app } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { prisma } from './config/database.js';
import { initializeSockets, publishShopEvent } from './sockets/index.js';
import { generateRecurringTasks } from './jobs/recurringTasks.js';
import { completeEndedServiceShifts } from './jobs/serviceShifts.js';
import { processPrintQueue } from './jobs/printWorker.js';
import { runTrackedWorker } from './jobs/workerHealth.js';

const server = http.createServer(app);
const origins = env.CORS_ORIGIN.split(',').map((value) => value.trim());
const io = new SocketServer(server, {
  cors: { origin: origins, credentials: true },
  allowRequest: (request, done) => done(null, !request.headers.origin || origins.includes(request.headers.origin)),
});
initializeSockets(io);

server.listen(env.PORT, '0.0.0.0', () => logger.info({ port: env.PORT, host: '0.0.0.0' }, 'Restaurant management API listening'));

let generatingTasks = false;
async function runTaskSchedules() {
  if (generatingTasks) return;
  generatingTasks = true;
  try { await runTrackedWorker('recurringTasks', async () => { await generateRecurringTasks(); await completeEndedServiceShifts(); }); }
  catch (error) { logger.error({ error }, 'Recurring task generation failed'); }
  finally { generatingTasks = false; }
}
const recurringTimer = setInterval(() => { void runTaskSchedules(); }, 60_000);
void runTaskSchedules();
let printing = false;
let printRetryAt = 0;
async function runPrintQueue() {
  if (printing || Date.now()<printRetryAt) return;
  printing = true;
  try { await runTrackedWorker('printQueue', processPrintQueue); }
  catch (error) { printRetryAt=Date.now()+60000; logger.error({ error }, 'Print queue processing failed'); }
  finally { printing = false; }
}
const printTimer = setInterval(() => { void runPrintQueue(); }, 15 * 1000);
let delivering = false;
let outboxRetryAt = 0;
const outboxTimer = setInterval(async () => {
  if (delivering || Date.now()<outboxRetryAt) return;
  delivering = true;
  try {
    await runTrackedWorker('liveEvents', async () => {
      const events = await prisma.outboxEvent.findMany({ where: { processedAt: null, attempts: { lt: 10 } }, take: 50, orderBy: { createdAt: 'asc' } });
      for (const event of events) {
        try {
          const payload = event.payload as { shopId?: string };
          await enqueuePush(event);
          if(!event.type.startsWith('push.')) await publishShopEvent(io, event.type, event.id, payload);
          await prisma.outboxEvent.update({ where: { id: event.id }, data: { processedAt: new Date(), attempts: { increment: 1 } } });
        } catch (error) {
          const failure = await prisma.outboxEvent.updateMany({ where: { id: event.id, processedAt: null }, data: { attempts: { increment: 1 } } });
          if (failure.count) logger.warn({ eventId: event.id, eventType: event.type, attempt: event.attempts + 1, error }, 'Live event delivery failed');
        }
      }
    });
  } catch (error) { outboxRetryAt=Date.now()+30000; logger.error({ error }, 'Outbox delivery failed'); }
  finally { delivering = false; }
}, 5 * 1000);

let pushing=false;
const pushTimer=setInterval(async()=>{if(pushing)return;pushing=true;try{await processPushQueue();}catch{logger.warn('Push worker temporarily failed');}finally{pushing=false;}},10000);

async function shutdown(signal: string) {
  logger.info({ signal }, 'Graceful shutdown started');
  clearInterval(recurringTimer);
  clearInterval(printTimer);
  clearInterval(outboxTimer);
  clearInterval(pushTimer);
  server.close(async () => { await io.close(); await prisma.$disconnect(); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
