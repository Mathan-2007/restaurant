import { env } from '../config/env.js';
import { prisma } from '../config/database.js';

const maximumAttempts = 5;
const claimLeaseMs = 60_000;
const acknowledgmentLimit = 2_048;

type PrintDelivery = { jobId: string; printerId: string; payload: string; paperWidth: number };
type BridgeConfig = { production: boolean; operatorUrl?: string; printerUrl?: string | null; token?: string };

class PrintDeliveryError extends Error {}

function bridgeEndpoint(config: BridgeConfig) {
  const value = config.production ? config.operatorUrl : config.printerUrl || config.operatorUrl;
  if (!value) throw new PrintDeliveryError('Printer bridge is not configured');
  let url: URL;
  try { url = new URL(value); }
  catch { throw new PrintDeliveryError('Printer bridge URL is invalid'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new PrintDeliveryError('Printer bridge URL is invalid');
  }
  if (config.production && (url.protocol !== 'https:' || !config.token || !/^[A-Za-z0-9._~+\/-]{32,512}={0,2}$/.test(config.token))) {
    throw new PrintDeliveryError('Production printing requires HTTPS and a configured bridge token');
  }
  url.pathname = `${url.pathname.replace(/\/$/, '')}/print`;
  return url;
}

async function readAcknowledgment(response: Response): Promise<Record<string, unknown>> {
  if (!response.ok || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json' || !response.body) {
    void response.body?.cancel().catch(() => undefined);
    throw new PrintDeliveryError('Printer bridge rejected delivery');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let length = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > acknowledgmentLimit) throw new PrintDeliveryError('Printer acknowledgment is too large');
      body += decoder.decode(value, { stream: true });
    }
    const acknowledgment: unknown = JSON.parse(body + decoder.decode());
    if (!acknowledgment || typeof acknowledgment !== 'object' || Array.isArray(acknowledgment)) {
      throw new PrintDeliveryError('Printer acknowledgment is invalid');
    }
    return acknowledgment as Record<string, unknown>;
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    if (error instanceof PrintDeliveryError) throw error;
    throw new PrintDeliveryError('Printer acknowledgment is invalid');
  } finally {
    reader.releaseLock();
  }
}

export async function deliverPrintJob(job: PrintDelivery, config: BridgeConfig) {
  const url = bridgeEndpoint(config);
  const headers = new Headers({ 'Content-Type': 'application/json', Accept: 'application/json' });
  if (config.production) headers.set('Authorization', `Bearer ${config.token}`);

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST', headers, body: JSON.stringify(job), redirect: 'error', signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new PrintDeliveryError('Printer bridge connection failed');
  }
  const result = await readAcknowledgment(response);
  if (result.jobId !== job.jobId) throw new PrintDeliveryError('Printer acknowledgment did not match the job');
  if (result.delivered === true && (result.simulated === undefined || result.simulated === false)) return 'PRINTED';
  if (!config.production && result.simulated === true && result.delivered === false) return 'SIMULATED';
  throw new PrintDeliveryError('Printer did not confirm delivery');
}

async function drainPrintQueue() {
  const expiredAt = new Date(Date.now() - claimLeaseMs);
  const availableClaim = [{ claimedAt: null }, { claimedAt: { lte: expiredAt } }];
  await prisma.printJob.updateMany({
    where: { status: 'PENDING', attempts: { gte: maximumAttempts }, OR: availableClaim },
    data: { status: 'FAILED', claimedAt: null, lastError: 'Print attempt expired without a delivery acknowledgment' },
  });
  const jobs = await prisma.printJob.findMany({
    where: { status: 'PENDING', attempts: { lt: maximumAttempts }, OR: availableClaim },
    include: { printer: true, ticket: { select: { shopId: true } } }, take: 25, orderBy: { createdAt: 'asc' },
  });
  let processed = 0;
  for (const job of jobs) {
    const claimedAt = new Date();
    const attempts = job.attempts + 1;
    const claimed = await prisma.printJob.updateMany({
      where: { id: job.id, attempts: job.attempts, status: 'PENDING', OR: availableClaim },
      data: { claimedAt, attempts, lastAttemptAt: claimedAt },
    });
    if (claimed.count !== 1) continue;

    const claim = { id: job.id, claimedAt, attempts, status: 'PENDING' as const };
    try {
      if (!job.printer.active || job.printer.shopId !== job.shopId || job.ticket.shopId !== job.shopId) {
        throw new PrintDeliveryError('The job does not have an active printer and ticket in its branch');
      }
      const status = await deliverPrintJob({ jobId: job.id, printerId: job.printerId, payload: job.payload, paperWidth: job.printer.paperWidth }, {
        production: env.NODE_ENV === 'production', operatorUrl: env.PRINT_BRIDGE_URL, printerUrl: job.printer.bridgeUrl, token: env.PRINT_BRIDGE_TOKEN,
      });
      const acknowledgedAt = status === 'PRINTED' ? new Date() : null;
      const result = await prisma.printJob.updateMany({
        where: claim, data: { status, claimedAt: null, bridgeAcknowledgedAt: acknowledgedAt, deliveredAt: acknowledgedAt, lastError: null },
      });
      if (result.count) {
        await prisma.outboxEvent.create({ data: { type: 'print.status.changed', payload: { shopId: job.shopId, ticketId: job.ticketId, jobId: job.id, status } } });
      }
      processed += result.count;
    } catch (error) {
      await prisma.printJob.updateMany({
        where: claim,
        data: {
          status: attempts >= maximumAttempts ? 'FAILED' : 'PENDING', claimedAt: null,
          lastError: error instanceof PrintDeliveryError ? error.message : 'Printer delivery failed',
        },
      });
    }
  }
  return processed;
}

let processing = false;

export async function processPrintQueue() {
  if (processing) return 0;
  processing = true;
  try { return await drainPrintQueue(); }
  finally { processing = false; }
}
