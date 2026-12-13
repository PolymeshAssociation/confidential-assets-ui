import type { ApiPromise } from '@polkadot/api';
import { xxhashAsHex } from '@polkadot/util-crypto';
import { nullifierPrefix } from '@polymesh/dart-wasm';
import { describe, expect, it, vi } from 'vitest';
import {
  NULLIFIER_BUCKET_PAGE_SIZE,
  NullifierLookupUnsupportedError,
  nullifierBucketKey,
  nullifierStorageKey,
  queryNullifiersSpent,
} from '../nullifierSpent';

const MAP_PREFIX =
  '0x8efdde7c7ab3e35b243263933b631af039d12ff120a68125098bd1fcd22db005';
const AT = '0x' + 'f0'.repeat(32);

const n = (head: string, fill: string) =>
  '0x' + head + fill.repeat((64 - head.length) / fill.length);

/** A fake API whose node holds `keys` under the nullifier map. */
function fakeApi(
  keys: string[],
  hashers: { isIdentity: boolean; type: string }[] = [
    { isIdentity: true, type: 'Identity' },
  ],
) {
  const getKeysPaged = vi.fn(
    async (prefix: string, count: number, startKey?: string) => {
      const sorted = keys.filter((k) => k.startsWith(prefix)).sort();
      const from = startKey ? sorted.findIndex((k) => k > startKey) : 0;
      const page = from < 0 ? [] : sorted.slice(from, from + count);
      return page.map((k) => ({ toHex: () => k }));
    },
  );
  const api = {
    query: {
      confidentialAssets: {
        accountStateCommitmentNullifiers: {
          keyPrefix: () => MAP_PREFIX,
          creator: {
            meta: { type: { isMap: true, asMap: { hashers } } },
          },
        },
      },
    },
    rpc: { state: { getKeysPaged } },
  } as unknown as ApiPromise;
  return { api, getKeysPaged };
}

describe('queryNullifiersSpent', () => {
  it('pins the v8.2.1 map prefix', () => {
    expect(
      xxhashAsHex('ConfidentialAssets', 128) +
        xxhashAsHex('AccountStateCommitmentNullifiers', 128).slice(2),
    ).toBe(MAP_PREFIX);
  });

  it('builds the bucket key from the first two bytes, as nullifierPrefix does', () => {
    const nullifier = n('27f4', 'ab');
    const bucket = nullifierBucketKey(MAP_PREFIX, nullifier);
    expect(bucket.endsWith('27f4')).toBe(true);
    expect(bucket).toBe(MAP_PREFIX + '27f4');
    expect(parseInt('27f4', 16)).toBe(nullifierPrefix(nullifier));
  });

  it('reports spent only on an exact key match in the bucket', async () => {
    const mine = n('27f4', 'ab');
    const neighbour = n('27f4', 'cd');
    const other = fakeApi([nullifierStorageKey(MAP_PREFIX, neighbour)]);
    expect(
      (
        await queryNullifiersSpent({
          polkadotApi: other.api,
          nullifiers: [mine],
          at: AT,
        })
      ).get(mine),
    ).toBe(false);

    const exact = fakeApi([
      nullifierStorageKey(MAP_PREFIX, neighbour),
      nullifierStorageKey(MAP_PREFIX, mine),
    ]);
    expect(
      (
        await queryNullifiersSpent({
          polkadotApi: exact.api,
          nullifiers: [mine],
          at: AT,
        })
      ).get(mine),
    ).toBe(true);
  });

  it('never sends a full nullifier to the node', async () => {
    const { api, getKeysPaged } = fakeApi([]);
    await queryNullifiersSpent({
      polkadotApi: api,
      nullifiers: [n('0001', 'ab'), n('ffff', 'cd'), n('27f4', 'ef')],
      at: AT,
    });
    expect(getKeysPaged).toHaveBeenCalledTimes(3);
    for (const [prefix] of getKeysPaged.mock.calls) {
      expect(prefix).toHaveLength(2 + 2 * 34);
    }
  });

  it('pages through a bucket larger than one page', async () => {
    const mine = n('27f4', 'ff');
    const keys = Array.from(
      { length: NULLIFIER_BUCKET_PAGE_SIZE + 3 },
      (_, i) => MAP_PREFIX + '27f4' + i.toString(16).padStart(60, '0'),
    );
    keys[keys.length - 1] = nullifierStorageKey(MAP_PREFIX, mine);
    const { api, getKeysPaged } = fakeApi(keys);
    const result = await queryNullifiersSpent({
      polkadotApi: api,
      nullifiers: [mine],
      at: AT,
    });
    expect(result.get(mine)).toBe(true);
    expect(getKeysPaged).toHaveBeenCalledTimes(2);
    const sorted = [...keys].sort();
    expect(getKeysPaged.mock.calls[0]).toEqual([
      MAP_PREFIX + '27f4',
      NULLIFIER_BUCKET_PAGE_SIZE,
      undefined,
      AT,
    ]);
    expect(getKeysPaged.mock.calls[1]).toEqual([
      MAP_PREFIX + '27f4',
      NULLIFIER_BUCKET_PAGE_SIZE,
      sorted[NULLIFIER_BUCKET_PAGE_SIZE - 1],
      AT,
    ]);
  });

  it('queries each distinct bucket once', async () => {
    const { api, getKeysPaged } = fakeApi([]);
    await queryNullifiersSpent({
      polkadotApi: api,
      nullifiers: [n('27f4', 'ab'), n('27f4', 'cd')],
      at: AT,
    });
    expect(getKeysPaged).toHaveBeenCalledOnce();
  });

  it('refuses a nullifier that is not 0x + 64 lowercase hex digits', async () => {
    const { api, getKeysPaged } = fakeApi([]);
    for (const bad of [
      n('27F4', 'ab'),
      '0x27f4',
      '27f4' + 'ab'.repeat(30),
      n('27f4', 'ab') + '00',
    ]) {
      await expect(
        queryNullifiersSpent({ polkadotApi: api, nullifiers: [bad], at: AT }),
      ).rejects.toThrow(/nullifiers/);
    }
    expect(getKeysPaged).not.toHaveBeenCalled();
  });

  it('throws NullifierLookupUnsupportedError when the map is not Identity-hashed', async () => {
    const { api, getKeysPaged } = fakeApi(
      [],
      [{ isIdentity: false, type: 'Blake2_128Concat' }],
    );
    await expect(
      queryNullifiersSpent({
        polkadotApi: api,
        nullifiers: [n('27f4', 'ab')],
        at: AT,
      }),
    ).rejects.toBeInstanceOf(NullifierLookupUnsupportedError);
    expect(getKeysPaged).not.toHaveBeenCalled();
  });
});
