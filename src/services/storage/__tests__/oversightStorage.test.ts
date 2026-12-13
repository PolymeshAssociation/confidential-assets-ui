import { stubLocalStorage } from '@/test/memoryStorage';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredOversightScan } from '../oversightStorage';
import {
  deleteOversightScansOfAccount,
  loadOversightScan,
  oversightStorageKey,
  parseStoredOversightScan,
  saveOversightScan,
} from '../oversightStorage';

const G = '0x' + '11'.repeat(32);
const A = '0x' + 'aa'.repeat(32);
const REF = '0x' + 'ab'.repeat(32);
const SCAN: StoredOversightScan = {
  version: 1,
  cursor: '0000007427/0000000002',
  scannedAt: 1797028000000,
  legs: [
    { settlementId: REF, legId: 0, role: 'auditor' },
    { settlementId: REF, legId: 1, role: 'mediator', roleIndex: 1 },
  ],
};

describe('oversightStorage', () => {
  beforeEach(() => {
    stubLocalStorage();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('round-trips a scan', () => {
    saveOversightScan(G, A, SCAN);
    expect(loadOversightScan(G, A)).toEqual(SCAN);
  });

  it('writes no field other than the listed ones', () => {
    saveOversightScan(G, A, {
      ...SCAN,
      amount: '5',
      legs: SCAN.legs.map((l) => ({
        ...l,
        amount: 5n,
        assetId: 3,
        sender: '0x01',
        bytes: new Uint8Array([1]),
      })),
    } as never);
    const raw = JSON.parse(localStorage.getItem(oversightStorageKey(G, A))!);
    expect(Object.keys(raw).sort()).toEqual([
      'cursor',
      'legs',
      'scannedAt',
      'version',
    ]);
    for (const leg of raw.legs) {
      for (const key of Object.keys(leg)) {
        expect(['settlementId', 'legId', 'role', 'roleIndex']).toContain(key);
      }
    }
  });

  it('drops malformed JSON and records with a warning', () => {
    expect(parseStoredOversightScan('{')).toBeNull();
    expect(
      parseStoredOversightScan(
        JSON.stringify({
          ...SCAN,
          legs: [{ ...SCAN.legs[0], role: 'sender' }],
        }),
      ),
    ).toBeNull();
    expect(
      parseStoredOversightScan(JSON.stringify({ ...SCAN, cursor: 'x' })),
    ).toBeNull();
    expect(console.warn).toHaveBeenCalledTimes(3);
  });

  it('is removed with the key on every network', () => {
    saveOversightScan(G, A, SCAN);
    saveOversightScan('0x22', A, SCAN);
    saveOversightScan(G, '0xbb', SCAN);
    deleteOversightScansOfAccount(A);
    expect(localStorage.length).toBe(1);
    expect(loadOversightScan(G, '0xbb')).toEqual(SCAN);
  });
});
