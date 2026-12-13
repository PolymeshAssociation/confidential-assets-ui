import { rolesByTransfer } from '@/components/observer/observerView';
import { SCAN_CHUNK } from '@/services/confidential/legChunks';
import { MAX_SCAN_LEGS } from '@/workers/dartProtocol';
import { describe, expect, it } from 'vitest';
import type { ScanOutcome } from '../scanPage';
import { SCAN_FAILED, scanPageLegs } from '../scanPage';

/** A leg whose first byte says what the fake worker answers for it. */
const leg = (n: number) => new Uint8Array([n % 256]);

/** A fake `scanLegs` with the worker's limit: a Receiver for each leg. */
function fakeScan(calls: number[], failOnCall?: number) {
  return (legs: Uint8Array[]) => {
    calls.push(legs.length);
    if (legs.length > MAX_SCAN_LEGS) {
      return Promise.reject(new Error('scanLegs takes at most 200 legs.'));
    }
    if (calls.length === failOnCall) {
      return Promise.reject(new Error('worker failed'));
    }
    return Promise.resolve({
      results: legs.map((): ScanOutcome => ({ ok: true, role: 'Receiver' })),
    });
  };
}

describe('scanPageLegs', () => {
  it('chunks within the worker limit', () => {
    expect(SCAN_CHUNK).toBeLessThanOrEqual(MAX_SCAN_LEGS);
  });

  it('sends a page above the worker limit in chunks and reads every leg', async () => {
    const legs = Array.from({ length: 250 }, (_, i) => leg(i));
    const calls: number[] = [];
    const results = await scanPageLegs(legs, fakeScan(calls));
    expect(calls.every((n) => n <= SCAN_CHUNK)).toBe(true);
    expect(calls.reduce((a, b) => a + b, 0)).toBe(250);
    expect(results).toHaveLength(250);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  it('marks only a failed chunk as unread, keeping the others in order', async () => {
    const legs = Array.from({ length: 120 }, (_, i) => leg(i));
    const calls: number[] = [];
    const results = await scanPageLegs(legs, fakeScan(calls, 2), 50);
    expect(calls).toEqual([50, 50, 20]);
    expect(results).toHaveLength(120);
    expect(results.slice(0, 50).every((r) => r.ok)).toBe(true);
    expect(results.slice(50, 100)).toEqual(
      Array.from({ length: 50 }, () => ({ ok: false, code: SCAN_FAILED })),
    );
    expect(results.slice(100).every((r) => r.ok)).toBe(true);
  });

  it('keeps the badges of the chunks that were read', async () => {
    const rows = Array.from({ length: 3 }, (_, i) => ({
      settlementId: `0x0${i}`,
    }));
    const results = await scanPageLegs(
      rows.map((_, i) => leg(i)),
      fakeScan([], 2),
      1,
    );
    const roles = rolesByTransfer(rows, results);
    expect([...roles.keys()]).toEqual(['0x00', '0x02']);
  });

  it('sends nothing for an empty page', async () => {
    const calls: number[] = [];
    expect(await scanPageLegs([], fakeScan(calls))).toEqual([]);
    expect(calls).toEqual([]);
  });
});
