import { stubLocalStorage } from '@/test/memoryStorage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredScan } from '../inboxStorage';
import {
  deleteScansOfAccount,
  loadScan,
  parseStoredScan,
  saveScan,
  scanResumePoint,
} from '../inboxStorage';

const REF = '0x' + 'ab'.repeat(32);
const SCAN: StoredScan = {
  version: 1,
  cursor: '0000007427/0000000002',
  scannedAt: 1797028000000,
  legs: [
    { settlementId: REF, legId: 0, roles: ['receiver'] },
    {
      settlementId: REF,
      legId: 1,
      roles: ['sender', 'mediator'],
      mediatorIndex: 2,
    },
  ],
};

describe('inboxStorage', () => {
  beforeEach(() => {
    stubLocalStorage();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('round-trips a scan, per network and account, and deletes it with the key', () => {
    saveScan('0xg1', '0xacc', SCAN);
    saveScan('0xg2', '0xacc', { ...SCAN, cursor: null });
    saveScan('0xg1', '0xother', SCAN);
    expect(loadScan('0xg1', '0xacc')).toEqual(SCAN);
    expect(loadScan('0xg2', '0xacc')?.cursor).toBeNull();
    deleteScansOfAccount('0xacc');
    expect(loadScan('0xg1', '0xacc')).toBeNull();
    expect(loadScan('0xg2', '0xacc')).toBeNull();
    expect(loadScan('0xg1', '0xother')).toEqual(SCAN);
  });

  it('drops a malformed record', () => {
    expect(parseStoredScan('{not json')).toBeNull();
    expect(parseStoredScan(JSON.stringify({ ...SCAN, version: 2 }))).toBeNull();
    expect(
      parseStoredScan(
        JSON.stringify({
          ...SCAN,
          legs: [{ settlementId: REF, legId: 0, roles: ['auditor'] }],
        }),
      ),
    ).toBeNull();
    expect(
      parseStoredScan(JSON.stringify({ ...SCAN, cursor: 'x' })),
    ).toBeNull();
    expect(parseStoredScan(JSON.stringify(SCAN))).toEqual(SCAN);
  });

  it('resumes from the cursor only if the indexer has reached its block', () => {
    expect(scanResumePoint({ stored: SCAN, lastProcessedHeight: 7427 })).toBe(
      SCAN.cursor,
    );
    expect(
      scanResumePoint({ stored: SCAN, lastProcessedHeight: 7426 }),
    ).toBeUndefined();
    expect(
      scanResumePoint({ stored: null, lastProcessedHeight: 9999 }),
    ).toBeUndefined();
  });
});
