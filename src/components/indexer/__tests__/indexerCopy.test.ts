import type { IndexerStatusView } from '@/context/indexer/IndexerContext';
import { describe, expect, it } from 'vitest';
import { BOUNDARY, lagNote, statusBadge, unavailable } from '../indexerCopy';

const ready = (
  level: 'synced' | 'behind' | 'far-behind',
  blocksBehind: number,
): IndexerStatusView => ({
  state: 'ready',
  version: '20.0.0-alpha.5',
  lastProcessedHeight: 7787,
  finalizedNumber: 7787 + blocksBehind,
  blocksBehind,
  approxMs: blocksBehind * 6000,
  level,
  checkedAt: 0,
});

const STATES: [string, IndexerStatusView, string][] = [
  ['not-configured', { state: 'not-configured' }, 'Indexer: off'],
  ['checking', { state: 'checking' }, 'Indexer: checking'],
  ['synced', ready('synced', 1), 'Indexer: in sync'],
  ['behind', ready('behind', 12), 'Indexer: 12 blocks behind'],
  ['far-behind', ready('far-behind', 500), 'Indexer: far behind'],
  [
    'unreachable',
    { state: 'unreachable', code: 'Timeout', lastOkAt: null },
    'Indexer: unreachable',
  ],
  [
    'older',
    { state: 'unsupported', reason: 'older', version: '19.7.1' },
    'Indexer: too old',
  ],
  [
    'wrong-network',
    { state: 'unsupported', reason: 'wrong-network' },
    'Indexer: other network',
  ],
  [
    'missing-fields',
    { state: 'unsupported', reason: 'missing-fields' },
    'Indexer: unsupported',
  ],
];

describe('statusBadge', () => {
  it.each(STATES)('%s has its badge and detail', (name, status, label) => {
    const copy = statusBadge(status);
    expect(copy.label).toBe(label);
    if (name === 'checking') expect(copy.detail).toBeNull();
    else expect(copy.detail).toBeTruthy();
  });

  it('says the details each state needs', () => {
    expect(statusBadge(ready('synced', 0)).detail).toBe(
      'polymesh-subquery 20.0.0-alpha.5, at block 7,787.',
    );
    expect(statusBadge(ready('behind', 12)).detail).toBe(
      "About 72 seconds behind the chain's finalized block. Newer items may be missing.",
    );
    expect(statusBadge(ready('far-behind', 500)).detail).toContain(
      'Use a transfer ID or an asset ID directly',
    );
    expect(statusBadge(STATES[5][1]).detail).toContain('(Timeout)');
    expect(statusBadge(STATES[6][1]).detail).toBe(
      'This indexer runs polymesh-subquery 19.7.1. Version 20.0.0-alpha.5 or later is needed; older ones miss confidential data.',
    );
  });
});

describe('unavailable', () => {
  it('names the fallback of each feature', () => {
    const off: IndexerStatusView = { state: 'not-configured' };
    expect(unavailable(off, 'browse').body).toContain(
      'You can still register with an asset ID.',
    );
    expect(unavailable(off, 'scan').body).toContain(
      'You can still open a transfer by its ID',
    );
    expect(unavailable(off, 'activity').body).toContain(
      'Your balance comes from the state saved on this device',
    );
    expect(unavailable(off, 'browse').retry).toBe(false);
    expect(unavailable(STATES[5][1], 'scan').retry).toBe(true);
  });
});

describe('lagNote', () => {
  it('shows a note only when behind', () => {
    expect(lagNote(ready('synced', 2))).toBeNull();
    expect(lagNote({ state: 'checking' })).toBeNull();
    expect(lagNote(ready('behind', 3))).toBe(
      'The indexer is 3 blocks behind the chain, so the newest items may be missing.',
    );
  });

  it('never claims the indexer sees nothing', () => {
    for (const line of Object.values(BOUNDARY)) {
      expect(line).not.toMatch(/sees nothing|can't link|cannot link/i);
    }
  });
});
