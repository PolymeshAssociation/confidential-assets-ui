import type { AssetRoleClaims } from '@/services/confidential/roleClaims';
import { createLatestRequest } from '@/utils/latestRequest';
import { describe, expect, it, vi } from 'vitest';
import {
  assetSubjectsSignature,
  recheckInto,
  wellFormedKeys,
} from '../useRoleClaims';

vi.mock('@/hooks/usePolymesh', () => ({ usePolymesh: () => ({}) }));

const KEY_A = `0x${'ab'.repeat(32)}`;
const KEY_B = `0x${'0c'.repeat(32)}`;

describe('wellFormedKeys', () => {
  it('normalises, drops malformed keys and duplicates, and sorts', () => {
    expect(
      wellFormedKeys([
        KEY_A.toUpperCase().replace('0X', '0x'),
        KEY_B,
        KEY_A,
        '0x12',
        'zz',
      ]),
    ).toEqual([KEY_B, KEY_A]);
  });
});

describe('assetSubjectsSignature', () => {
  it('is the same for the same keys in another order or case', () => {
    expect(
      assetSubjectsSignature({
        creatorDid: '0x01',
        auditors: [KEY_A, KEY_B],
        mediators: [],
      }),
    ).toBe(
      assetSubjectsSignature({
        creatorDid: '0x01',
        auditors: [KEY_B, KEY_A.toUpperCase().replace('0X', '0x'), '0x1'],
        mediators: [],
      }),
    );
  });

  it('differs by role and creator', () => {
    const auditor = assetSubjectsSignature({
      auditors: [KEY_A],
      mediators: [],
    });
    expect(auditor).not.toBe(
      assetSubjectsSignature({ auditors: [], mediators: [KEY_A] }),
    );
    expect(auditor).not.toBe(
      assetSubjectsSignature({
        creatorDid: '0x01',
        auditors: [KEY_A],
        mediators: [],
      }),
    );
  });

  it("is '' for null and for nothing to look up", () => {
    expect(assetSubjectsSignature(null)).toBe('');
    expect(assetSubjectsSignature({ auditors: ['0x12'], mediators: [] })).toBe(
      '',
    );
    expect(
      assetSubjectsSignature({
        creatorDid: '0x01',
        auditors: [],
        mediators: [],
      }),
    ).not.toBe('');
  });
});

describe('recheckInto', () => {
  const value = { ok: true } as unknown as AssetRoleClaims;

  it('settles the lookup ready with a fresh answer', async () => {
    const latest = createLatestRequest();
    const set = vi.fn();
    await expect(recheckInto(async () => value, latest, set)).resolves.toBe(
      value,
    );
    expect(set).toHaveBeenCalledWith({ state: 'ready', value });
  });

  it('settles the lookup failed when the read rejects, drops the read it replaced, and rethrows', async () => {
    const latest = createLatestRequest();
    const set = vi.fn();
    // A debounced read in flight (lookup "loading"): recheck replaces it.
    const older = latest.begin();
    await expect(
      recheckInto(
        async () => {
          throw new Error('node down');
        },
        latest,
        set,
      ),
    ).rejects.toThrow('node down');
    expect(set).toHaveBeenCalledWith({ state: 'failed' });
    expect(latest.isCurrent(older)).toBe(false);
  });

  it('leaves the lookup to a newer request that started meanwhile', async () => {
    const latest = createLatestRequest();
    const set = vi.fn();
    const pending = recheckInto(
      async () => {
        latest.begin(); // a newer read starts while this one is in flight
        throw new Error('late');
      },
      latest,
      set,
    );
    await expect(pending).rejects.toThrow('late');
    expect(set).not.toHaveBeenCalled();
  });
});
