import { fakeUnlockSource } from '@/test/fakeWorker';
import { describe, expect, it } from 'vitest';
import {
  createMediatorDecisionLog,
  rejectedSettlements,
} from '../mediatorDecisionLog';

const A = '0xaa';
const B = '0xbb';
const REF = '0x' + '01'.repeat(32);
const OTHER = '0x' + '02'.repeat(32);

function mounted(worker: ReturnType<typeof fakeUnlockSource>) {
  const log = createMediatorDecisionLog(worker);
  log.subscribe(() => {});
  log.reset(A);
  return log;
}

describe('mediator decision log', () => {
  it('keeps only the public fields of a decision', () => {
    const log = mounted(fakeUnlockSource(A));
    const leg = {
      settlementId: REF,
      legId: 0,
      accept: true,
      since: 5,
      // What a caller might pass along by mistake: never kept.
      values: { amount: 10n, assetId: 3, sender: '0xs', receiver: '0xr' },
    };
    log.add(leg);
    expect(log.getSnapshot()).toEqual([
      { settlementId: REF, legId: 0, accept: true, since: 5 },
    ]);
  });

  it('is cleared by a lock', () => {
    const worker = fakeUnlockSource(A);
    const log = mounted(worker);
    log.add({ settlementId: REF, legId: 0, accept: true, since: 1 });
    worker.set(null);
    expect(log.getSnapshot()).toEqual([]);
  });

  it('is cleared when another key is unlocked', () => {
    const worker = fakeUnlockSource(A);
    const log = mounted(worker);
    log.add({ settlementId: REF, legId: 0, accept: true, since: 1 });
    worker.set(B);
    expect(log.getSnapshot()).toEqual([]);
  });

  it('is cleared when another key is selected', () => {
    const log = mounted(fakeUnlockSource(A));
    log.add({ settlementId: REF, legId: 0, accept: true, since: 1 });
    log.reset(B);
    expect(log.getSnapshot()).toEqual([]);
  });

  it('a one-operation unlock: the entry added after the lock shows until the next change', () => {
    const worker = fakeUnlockSource(A);
    const log = mounted(worker);
    worker.set(null); // the operation's own lock, before the decision returns
    log.add({ settlementId: REF, legId: 0, accept: true, since: 1 });
    expect(log.getSnapshot()).toHaveLength(1);
    worker.set(null);
    expect(log.getSnapshot()).toEqual([]);
  });

  it('keeps one entry per leg, the latest first', () => {
    const log = mounted(fakeUnlockSource(A));
    log.add({ settlementId: REF, legId: 0, accept: true, since: 1 });
    log.add({ settlementId: OTHER, legId: 1, accept: true, since: 2 });
    log.add({ settlementId: REF, legId: 0, accept: false, since: 3 });
    expect(log.getSnapshot().map((d) => [d.settlementId, d.since])).toEqual([
      [REF, 3],
      [OTHER, 2],
    ]);
  });

  it('lists the transfers with a rejection', () => {
    expect([
      ...rejectedSettlements([
        { settlementId: REF, legId: 0, accept: false, since: 1 },
        { settlementId: OTHER, legId: 0, accept: true, since: 1 },
      ]),
    ]).toEqual([REF]);
  });
});
