// Integration test against a local dev chain (ws://localhost:9944, spec 8002010).
// Run with `pnpm test:chain`. Excluded from `pnpm test`.
// Set CHAIN_TEST_NODE_URL to use another node (the .env VITE_POLYMESH_NODE_URL is
// deliberately not used: it points at the public testnet).
//
// A proof from a leaf past the first group of 64 (the exclusive maxLeafIndex
// bound) is covered in services/confidential/__tests__/settlementScenarios.chain.test.ts.
//
// Other chain test files run alongside this one and update both trees, so each read that must
// agree with a tree's last update is retried until no update came in between (`stableRead`).
import { ApiPromise, WsProvider } from '@polkadot/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  buildAccountLeafPathWithRoot,
  buildAssetLeafPathWithRoot,
} from '@/test/chain/leafPaths';
import { createDartHandler } from '@/workers/dartHandler';
import * as lib from '@polymesh/dart-wasm';
import {
  getAssetCurveTreeState,
  readAccountLeafPathInputs,
  readAssetLeafPathInputs,
} from '../curveTreeQueries';

const NODE_URL = process.env.CHAIN_TEST_NODE_URL ?? 'ws://localhost:9944';

describe('curve tree queries against the dev chain', () => {
  let api: ApiPromise;

  beforeAll(async () => {
    api = await ApiPromise.create({ provider: new WsProvider(NODE_URL) });
  });

  afterAll(async () => {
    await api?.disconnect();
  });

  const accountLastUpdate = async () =>
    (
      await api.query.confidentialAssets.accountCurveTreeLastUpdate()
    ).blockNumber.toNumber();
  const assetLastUpdate = async () =>
    (
      await api.query.confidentialAssets.assetCurveTreeLastUpdate()
    ).blockNumber.toNumber();

  it('builds an account leaf path at the last update, or reports an empty tree', async () => {
    const { block, outcome } = await stableRead(
      accountLastUpdate,
      () =>
        buildAccountLeafPathWithRoot({
          currentLeafIndex: 0n,
          polkadotApi: api,
        }),
      (pathAndRoot) => pathAndRoot.free(),
    );
    if (block === 0) {
      await expect(outcome).rejects.toThrow('Account tree has no root yet');
    } else {
      const pathAndRoot = await outcome;
      expect(pathAndRoot.rootBlock()).toBe(block);
      pathAndRoot.free();
    }
  });

  it('builds an asset leaf path at the last update, or reports an empty tree', async () => {
    const { block, outcome } = await stableRead(
      assetLastUpdate,
      () =>
        buildAssetLeafPathWithRoot({
          currentLeafIndex: 0n,
          polkadotApi: api,
        }),
      ({ leafPath, leafPathWithRoot }) => {
        leafPath.free();
        leafPathWithRoot.free();
      },
    );
    if (block === 0) {
      await expect(outcome).rejects.toThrow('Asset tree has no root yet');
    } else {
      const { leafPath, leafPathWithRoot } = await outcome;
      expect(leafPathWithRoot.rootBlock()).toBe(block);
      leafPath.free();
      leafPathWithRoot.free();
    }
  });

  it('builds in the worker the bytes that an independent page-side build gives', async () => {
    // The reference reads the chain with the code these paths were built with before the
    // worker existed (below), not with read*LeafPathInputs: a reader bug shows up here.
    const handler = createDartHandler(lib);
    const build = (op: 'accountLeafPath' | 'assetLeafPath', args: unknown) => {
      const response = structuredClone(
        handler.handle(structuredClone({ id: 1, op, args }) as never),
      );
      if (!response.ok) throw new Error(response.error.message);
      return (response.result as { pathBytes: Uint8Array }).pathBytes;
    };

    const accountBlock = await accountLastUpdate();
    if (accountBlock !== 0) {
      const apiAt = await api.at(
        await api.rpc.chain.getBlockHash(accountBlock),
      );
      const leafCount = (
        await apiAt.query.confidentialAssets.accountLeaves.keys()
      ).length;
      for (const leafIndex of new Set([0n, BigInt(leafCount - 1)])) {
        // The tree may have grown since `accountBlock`, never shrunk: the leaf is still there.
        const { block, outcome } = await stableRead(accountLastUpdate, () =>
          readAccountLeafPathInputs({
            currentLeafIndex: leafIndex,
            polkadotApi: api,
          }),
        );
        const inputs = await outcome;
        // One tree, one block: no update came between the two reads.
        expect(inputs.blockNumber).toBe(block);
        const reference = await referenceAccountPath(api, leafIndex, block);
        expect(build('accountLeafPath', inputs), `leaf ${leafIndex}`).toEqual(
          reference,
        );
      }
    }

    const { block: assetBlock, outcome: assetState } = await stableRead(
      assetLastUpdate,
      () => getAssetCurveTreeState(api),
    );
    if (assetBlock !== 0) {
      const { blockHash, blockNumber } = await assetState;
      expect(blockNumber).toBe(assetBlock);
      const apiAt = await api.at(blockHash);
      const leafCount = (
        await apiAt.query.confidentialAssets.assetLeaves.keys()
      ).length;
      for (const leafIndex of new Set([0n, BigInt(leafCount - 1)])) {
        const inputs = await readAssetLeafPathInputs({
          currentLeafIndex: leafIndex,
          polkadotApi: api,
          blockHash,
          blockNumber,
        });
        const reference = await referenceAssetPath(api, leafIndex, blockNumber);
        expect(build('assetLeafPath', inputs), `leaf ${leafIndex}`).toEqual(
          reference,
        );
      }
    }
  });
});

/**
 * Runs `read` between two reads of a tree's last update block, until both give the same block
 * (at most 10 tries): chain test files running alongside this one update the trees.
 * @returns that block, and `read`'s outcome as a promise (it may be a rejection)
 */
async function stableRead<T>(
  lastUpdate: () => Promise<number>,
  read: () => Promise<T>,
  discard?: (value: T) => void,
): Promise<{ block: number; outcome: Promise<T> }> {
  for (let attempt = 1; ; attempt++) {
    const block = await lastUpdate();
    const result = await read().then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    if ((await lastUpdate()) === block || attempt === 10) {
      return {
        block,
        outcome: result.ok
          ? Promise.resolve(result.value)
          : Promise.reject(result.error),
      };
    }
    if (result.ok) discard?.(result.value);
  }
}

// The page-side builders as they were before paths moved to the worker (commit ea971f8),
// reading the chain themselves. Kept here as an independent reference.

/** Every index from `min` (inclusive) to `max` (exclusive). */
function range(min: bigint, max: bigint): bigint[] {
  const out: bigint[] = [];
  for (let i = min; i < max; i++) out.push(i);
  return out;
}

async function referenceAccountPath(
  api: ApiPromise,
  leafIndex: bigint,
  blockNumber: number,
): Promise<Uint8Array> {
  const apiAt = await api.at(await api.rpc.chain.getBlockHash(blockNumber));
  const height = (
    await apiAt.query.confidentialAssets.accountCurveTreeHeight()
  ).toNumber();
  const builder = new lib.AccountLeafPathBuilder(
    leafIndex,
    height,
    blockNumber,
  );
  try {
    const leaves = range(builder.minLeafIndex(), builder.maxLeafIndex());
    (await apiAt.query.confidentialAssets.accountLeaves.multi(leaves)).forEach(
      (o, i) => {
        if (o.isSome) builder.setLeaf(leaves[i], o.unwrap().toU8a());
      },
    );
    (
      await apiAt.query.confidentialAssets.accountInnerNodes.multi(
        builder.nodeLocations(),
      )
    ).forEach((o, i) => {
      if (o.isSome) builder.setNodeAtIndex(i, o.unwrap().toU8a());
    });
    const root =
      await apiAt.query.confidentialAssets.accountCurveTreeRoots(blockNumber);
    builder.setRoot(root.unwrap().root.toU8a());
    const path = builder.buildLeafPathWithRoot();
    try {
      return path.toBytes();
    } finally {
      path.free();
    }
  } finally {
    builder.free();
  }
}

async function referenceAssetPath(
  api: ApiPromise,
  leafIndex: bigint,
  blockNumber: number,
): Promise<Uint8Array> {
  const apiAt = await api.at(await api.rpc.chain.getBlockHash(blockNumber));
  const height = (
    await apiAt.query.confidentialAssets.assetCurveTreeHeight()
  ).toNumber();
  const builder = new lib.AssetLeafPathBuilder(leafIndex, height, blockNumber);
  try {
    const leaves = range(builder.minLeafIndex(), builder.maxLeafIndex());
    (await apiAt.query.confidentialAssets.assetLeaves.multi(leaves)).forEach(
      (o, i) => {
        if (o.isSome) builder.setLeaf(leaves[i], o.unwrap().toU8a());
      },
    );
    (
      await apiAt.query.confidentialAssets.assetInnerNodes.multi(
        builder.nodeLocations(),
      )
    ).forEach((o, i) => {
      if (o.isSome) builder.setNodeAtIndex(i, o.unwrap().toU8a());
    });
    const path = builder.buildLeafPath();
    try {
      return path.toBytes();
    } finally {
      path.free();
    }
  } finally {
    builder.free();
  }
}
