import type { ApiPromise } from '@polkadot/api';
import { AccountLeafPathBuilder } from '@polymesh/dart-wasm';
import { describe, expect, it } from 'vitest';

import { buildAccountLeafPathWithRoot } from '@/test/chain/leafPaths';
import { leafIndexRange } from '../curveTreeQueries';

describe('leafIndexRange', () => {
  it('excludes the max', () => {
    expect(leafIndexRange(3n, 6n)).toEqual([3n, 4n, 5n]);
    expect(leafIndexRange(3n, 3n)).toEqual([]);
  });
});

describe('buildAccountLeafPathWithRoot', () => {
  it('reads exactly [minLeafIndex, maxLeafIndex) at the root block', async () => {
    const leafIndex = 130n;
    const height = 3;
    const blockNumber = 7;

    const probe = new AccountLeafPathBuilder(leafIndex, height, blockNumber);
    const min = probe.minLeafIndex();
    const max = probe.maxLeafIndex();
    const locations = probe.nodeLocations().length;
    probe.free();

    let requestedLeaves: bigint[] = [];
    let requestedNodes = 0;
    const none = { isSome: false, isNone: true };
    const apiAt = {
      query: {
        confidentialAssets: {
          accountCurveTreeHeight: async () => ({ toNumber: () => height }),
          accountLeaves: {
            multi: async (indices: bigint[]) => {
              requestedLeaves = indices;
              return indices.map(() => none);
            },
          },
          accountInnerNodes: {
            multi: async (locs: Uint8Array[]) => {
              requestedNodes = locs.length;
              return locs.map(() => none);
            },
          },
          accountCurveTreeRoots: async () => none,
        },
      },
    };
    const api = {
      query: {
        confidentialAssets: {
          accountCurveTreeLastUpdate: async () => ({
            blockNumber: { toNumber: () => blockNumber },
          }),
        },
      },
      rpc: { chain: { getBlockHash: async () => '0x00' } },
      at: async () => apiAt,
    } as unknown as ApiPromise;

    // No root is stored, so the build stops after the reads.
    await expect(
      buildAccountLeafPathWithRoot({
        currentLeafIndex: leafIndex,
        polkadotApi: api,
      }),
    ).rejects.toThrow('Account tree root not found');

    expect(requestedLeaves[0]).toBe(min);
    expect(requestedLeaves.at(-1)).toBe(max - 1n);
    expect(BigInt(requestedLeaves.length)).toBe(max - min);
    expect(requestedNodes).toBe(locations);
  });
});
