import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deliverPrintJob, processPrintQueue } from '../src/jobs/printWorker.js';

const database = vi.hoisted(() => ({ findMany: vi.fn(), updateMany: vi.fn() }));
vi.mock('../src/config/database.js', () => ({ prisma: { printJob: database } }));
vi.mock('../src/config/env.js', () => ({ env: { NODE_ENV: 'test' } }));

const job = { jobId: 'print-job', printerId: 'printer', payload: 'KITCHEN ORDER', paperWidth: 58 };
const operatorUrl = 'https://bridge.example.test/kitchen';
const printerUrl = 'http://127.0.0.1:14318';
const token = 'fixture-token-0123456789-abcdefghijk';
const production = { production: true, operatorUrl, printerUrl, token };
const development = { production: false, printerUrl };
const acknowledgment = (result: unknown) => Response.json(result);
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', request);
  database.updateMany.mockResolvedValue({ count: 1 });
});

afterEach(() => vi.unstubAllGlobals());

describe('printer bridge contract', () => {
  it('uses authenticated HTTPS for production and passes the same job ID on retries', async () => {
    request.mockImplementation(async () => acknowledgment({ jobId: job.jobId, delivered: true }));
    await expect(deliverPrintJob(job, production)).resolves.toBe('PRINTED');
    await expect(deliverPrintJob(job, production)).resolves.toBe('PRINTED');
    expect(request).toHaveBeenCalledTimes(2);
    for (const [url, options] of request.mock.calls) {
      expect(String(url)).toBe(`${operatorUrl}/print`);
      expect(options?.redirect).toBe('error');
      expect(new Headers(options?.headers).get('authorization')).toBe(`Bearer ${token}`);
      expect(JSON.parse(String(options?.body))).toEqual(job);
    }
  });

  it('requires production bridge settings before dispatch', async () => {
    await expect(deliverPrintJob(job, { production: true, printerUrl })).rejects.toThrow('not configured');
    await expect(deliverPrintJob(job, { ...production, operatorUrl: printerUrl })).rejects.toThrow('requires HTTPS');
    await expect(deliverPrintJob(job, { ...production, token: 'too-short' })).rejects.toThrow('bridge token');
    expect(request).not.toHaveBeenCalled();
  });

  it('recognizes the simulator separately and excludes it from production', async () => {
    request.mockImplementation(async () => acknowledgment({ jobId: job.jobId, delivered: false, simulated: true }));
    await expect(deliverPrintJob(job, development)).resolves.toBe('SIMULATED');
    await expect(deliverPrintJob(job, production)).rejects.toThrow('did not confirm delivery');
    expect(new Headers(request.mock.calls[0][1]?.headers).has('authorization')).toBe(false);
  });

  it('requires a bounded, matching, noncontradictory acknowledgment', async () => {
    request.mockResolvedValueOnce(acknowledgment({ jobId: 'another-job', delivered: true }));
    request.mockResolvedValueOnce(acknowledgment({ jobId: job.jobId, delivered: true, simulated: true }));
    request.mockResolvedValueOnce(acknowledgment({ jobId: job.jobId, delivered: true, details: 'x'.repeat(4096) }));
    await expect(deliverPrintJob(job, production)).rejects.toThrow('did not match the job');
    await expect(deliverPrintJob(job, development)).rejects.toThrow('did not confirm delivery');
    await expect(deliverPrintJob(job, production)).rejects.toThrow('too large');
  });

  it('records its own error when the bridge responds with a failure', async () => {
    request.mockResolvedValue(Response.json({ error: 'Untrusted bridge error details' }, { status: 503 }));
    await expect(deliverPrintJob(job, production)).rejects.toThrow(/^Printer bridge rejected delivery$/);
  });
});

describe('print queue leases', () => {
  const queued = { id: job.jobId, printerId: job.printerId, payload: job.payload, attempts: 4, shopId: 'branch', ticket: { shopId: 'branch' }, printer: { shopId: 'branch', active: true, bridgeUrl: printerUrl, paperWidth: job.paperWidth } };

  it('recovers expired final claims and leaves only unexpired claims pending', async () => {
    database.findMany.mockResolvedValue([]);
    await expect(processPrintQueue()).resolves.toBe(0);
    expect(database.updateMany).toHaveBeenCalledWith({
      where: { status: 'PENDING', attempts: { gte: 5 }, OR: [{ claimedAt: null }, { claimedAt: { lte: expect.any(Date) } }] },
      data: { status: 'FAILED', claimedAt: null, lastError: expect.any(String) },
    });
  });

  it('fences completion by claim time and attempt and counts only committed deliveries', async () => {
    database.findMany.mockResolvedValue([queued]);
    database.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    request.mockResolvedValue(acknowledgment({ jobId: job.jobId, delivered: true }));
    await expect(processPrintQueue()).resolves.toBe(0);
    const claimedAt = database.updateMany.mock.calls[1][0].data.claimedAt;
    expect(database.updateMany).toHaveBeenLastCalledWith({
      where: { id: job.jobId, claimedAt, attempts: 5, status: 'PENDING' },
      data: { status: 'PRINTED', claimedAt: null, bridgeAcknowledgedAt: expect.any(Date), deliveredAt: expect.any(Date), lastError: null },
    });
  });

  it('does not dispatch jobs with a printer from a different branch', async () => {
    database.findMany.mockResolvedValue([{ ...queued, printer: { ...queued.printer, shopId: 'other-branch' } }]);
    await expect(processPrintQueue()).resolves.toBe(0);
    expect(request).not.toHaveBeenCalled();
    expect(database.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { status: 'FAILED', claimedAt: null, lastError: expect.stringContaining('branch') } }));
  });
});
