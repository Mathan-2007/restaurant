import assert from 'node:assert/strict';
import test from 'node:test';
import { reportDates } from '../frontend/src/services/reportDates.ts';

test('Today starts at the branch day boundary in India', () => {
  const now = new Date('2026-11-29T04:45:00Z');
  const dates = reportDates('today', '', '', now, 'Asia/Kolkata');
  assert.equal(dates.start.toISOString(), '2026-11-28T18:30:00.000Z');
  assert.equal(dates.end.toISOString(), now.toISOString());
});

test('Custom dates span the real 23-hour spring-forward day', () => {
  const dates = reportDates('custom', '2026-03-08', '2026-03-08', new Date('2026-03-08T12:00:00Z'), 'America/New_York');
  assert.equal(dates.start.toISOString(), '2026-03-08T05:00:00.000Z');
  assert.equal(dates.end.toISOString(), '2026-03-09T03:59:59.999Z');
});

test('Last month includes the local leap-day boundary', () => {
  const dates = reportDates('lastmonth', '', '', new Date('2024-03-12T12:00:00Z'), 'Asia/Kolkata');
  assert.equal(dates.start.toISOString(), '2024-01-31T18:30:00.000Z');
  assert.equal(dates.end.toISOString(), '2024-02-29T18:29:59.999Z');
});
