import type { ApiPromise } from '@polkadot/api';
import { describe, expect, it, vi } from 'vitest';
import { findAccountLeaves, leafSearchedFor } from '../accountLeafLookup';

const AT = '0x' + 'f0'.repeat(32);
const leafHex = (i: bigint) => '0x' + i.toString(16).padStart(64, '0');

/** A fake API holding leaves `0 .. next`, leaf `i` being `leafHex(i)` unless overridden. */
function fakeApi(next: bigint, overrides: Map<bigint, string> = new Map()) {
  const multi = vi.fn(async (indices: bigint[]) =>
    indices.map((i) => {
      const hex = overrides.get(i) ?? leafHex(i);
      return { isSome: i < next, unwrap: () => ({ toHex: () => hex }) };
    }),
  );
  const at = vi.fn(async () => ({
    query: {
      confidentialAssets: {
        nextAccountLeafIndex: async () => ({ toBigInt: () => next }),
        accountLeaves: { multi },
      },
    },
  }));
  const api = { at } as unknown as ApiPromise;
  /** Each multi call as `[first, end)`. */
  const ranges = () =>
    multi.mock.calls.map(([indices]) => [
      indices[0],
      indices[indices.length - 1] + 1n,
    ]);
  return { api, at, multi, ranges };
}

describe('findAccountLeaves', () => {
  it('finds a commitment scanning back from the tip in chunks aligned to 256', async () => {
    const { api, at, ranges } = fakeApi(600n);
    const result = await findAccountLeaves({
      polkadotApi: api,
      commitments: [leafHex(100n)],
      fromLeafIndex: 0n,
      at: AT,
    });
    expect(at).toHaveBeenCalledWith(AT);
    expect(ranges()).toEqual([
      [512n, 600n],
      [256n, 512n],
      [0n, 256n],
    ]);
    expect(result.found.get(leafHex(100n))).toBe(100n);
    expect(typeof result.found.get(leafHex(100n))).toBe('bigint');
    expect(result.complete).toBe(true);
  });

  it('stops at fromLeafIndex and reports the scan complete', async () => {
    const { api, ranges } = fakeApi(600n);
    const result = await findAccountLeaves({
      polkadotApi: api,
      commitments: [leafHex(5n)],
      fromLeafIndex: 300n,
      at: AT,
    });
    expect(ranges()).toEqual([
      [512n, 600n],
      [300n, 512n],
    ]);
    expect(result.found.size).toBe(0);
    expect(result.complete).toBe(true);
  });

  it('finds several commitments in one pass and stops when all are found', async () => {
    const { api, ranges } = fakeApi(1000n);
    const result = await findAccountLeaves({
      polkadotApi: api,
      commitments: [leafHex(999n), leafHex(700n)],
      fromLeafIndex: 0n,
      at: AT,
    });
    expect(ranges()).toEqual([
      [768n, 1000n],
      [512n, 768n],
    ]);
    expect(result.found).toEqual(
      new Map([
        [leafHex(999n), 999n],
        [leafHex(700n), 700n],
      ]),
    );
  });

  it('keeps the highest index of a repeated commitment', async () => {
    const twice = leafHex(1n);
    const { api } = fakeApi(
      300n,
      new Map([
        [10n, twice],
        [290n, twice],
      ]),
    );
    const result = await findAccountLeaves({
      polkadotApi: api,
      commitments: [twice],
      fromLeafIndex: 0n,
      at: AT,
    });
    expect(result.found.get(twice)).toBe(290n);
  });

  it('reports an incomplete scan at maxLeaves', async () => {
    const { api, multi } = fakeApi(1000n);
    const result = await findAccountLeaves({
      polkadotApi: api,
      commitments: [leafHex(3n)],
      fromLeafIndex: 0n,
      at: AT,
      maxLeaves: 400n,
    });
    const read = multi.mock.calls.reduce((n, [ix]) => n + ix.length, 0);
    expect(read).toBe(400);
    expect(result.found.size).toBe(0);
    expect(result.complete).toBe(false);
    // Leaves 600 to 999 were read: a leaf that can't be below 600 is ruled out, one that can is not.
    expect(result.readFrom).toBe(600n);
    expect(leafSearchedFor(result, leafHex(3n), 600n)).toBe(true);
    expect(leafSearchedFor(result, leafHex(3n), 0n)).toBe(false);
  });

  it('makes no query for an empty list', async () => {
    const { api, at, multi } = fakeApi(600n);
    const result = await findAccountLeaves({
      polkadotApi: api,
      commitments: [],
      fromLeafIndex: 0n,
      at: AT,
    });
    expect(at).not.toHaveBeenCalled();
    expect(multi).not.toHaveBeenCalled();
    expect(result).toEqual({ found: new Map(), complete: true, readFrom: 0n });
  });
});
