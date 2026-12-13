import type { CurveTreePathInputs } from '@/workers/dartProtocol';
import type { ApiPromise } from '@polkadot/api';
import type { ApiDecoration } from '@polkadot/api/types';
import {
  AccountLeafPathBuilder,
  AssetLeafPathBuilder,
} from '@polymesh/dart-wasm';

/**
 * The leaf indices a path needs: `min` inclusive up to `max` exclusive.
 * `maxLeafIndex()` is one past the last index, so a `<=` loop reads one leaf
 * too many.
 */
export function leafIndexRange(min: bigint, max: bigint): bigint[] {
  const indices: bigint[] = [];
  for (let i = min; i < max; i++) {
    indices.push(i);
  }
  return indices;
}

/**
 * Parameters for building curve tree leaf path with root
 * Used for both account and asset curve trees
 */
export interface BuildCurveTreeLeafPathParams {
  /**
   * Current leaf index from state
   */
  currentLeafIndex: bigint;
  /**
   * Polkadot API instance
   */
  polkadotApi: ApiPromise;
}

/** The part of the two leaf path builders that reading and building a path use. */
interface LeafPathBuilder {
  minLeafIndex(): bigint;
  maxLeafIndex(): bigint;
  nodeLocations(): Uint8Array[];
  setLeaf(leafIndex: bigint, leaf?: Uint8Array | null): void;
  setNodeAtIndex(locationIndex: number, node?: Uint8Array | null): void;
  setRoot(root: Uint8Array): void;
  free(): void;
}

/**
 * Read the account curve tree data a leaf path needs, at the tree's last update: the builder's
 * arguments, the leaves, the inner nodes and the root. Building the path from them
 * (`AccountLeafPathBuilder.buildLeafPathWithRoot`) is left to the caller: the first path built
 * in a wasm instance takes most of a second, so the app builds it in the DART worker
 * (`DartApi.accountLeafPath`). Constructing a builder here only computes which leaves and nodes
 * to read.
 *
 * @throws Error if the tree has no root yet, or the root is missing at its block
 */
export async function readAccountLeafPathInputs(
  params: BuildCurveTreeLeafPathParams,
): Promise<CurveTreePathInputs> {
  const { currentLeafIndex, polkadotApi } = params;

  const curveTreeLastUpdate =
    await polkadotApi.query.confidentialAssets.accountCurveTreeLastUpdate();
  const blockNumber = curveTreeLastUpdate.blockNumber.toNumber();
  // A tree that was never updated has no root: its last update is block 0, and
  // a node doesn't keep the state of that block.
  if (blockNumber === 0) {
    throw new Error(
      'Account tree has no root yet (no account registered). Cannot proceed with proof generation.',
    );
  }

  // Get the API at the root's block: the tree height, leaves, nodes and root
  // must all be read at that one block.
  const blockHash = await polkadotApi.rpc.chain.getBlockHash(
    curveTreeLastUpdate.blockNumber,
  );
  const apiAt = await polkadotApi.at(blockHash);
  const treeHeight = (
    await apiAt.query.confidentialAssets.accountCurveTreeHeight()
  ).toNumber();

  const builder = new AccountLeafPathBuilder(
    currentLeafIndex,
    treeHeight,
    blockNumber,
  );
  try {
    // Leaves: minLeafIndex() is inclusive, maxLeafIndex() is exclusive.
    const leafIndices = leafIndexRange(
      builder.minLeafIndex(),
      builder.maxLeafIndex(),
    );
    const leafOptions =
      await apiAt.query.confidentialAssets.accountLeaves.multi(leafIndices);
    const leaves: CurveTreePathInputs['leaves'] = [];
    leafOptions.forEach((option, i) => {
      if (option.isSome) {
        leaves.push({ index: leafIndices[i], bytes: option.unwrap().toU8a() });
      }
    });

    // Inner nodes, set by their index in nodeLocations()
    const nodeOptions =
      await apiAt.query.confidentialAssets.accountInnerNodes.multi(
        builder.nodeLocations(),
      );
    const nodes: CurveTreePathInputs['nodes'] = [];
    nodeOptions.forEach((option, i) => {
      if (option.isSome)
        nodes.push({ index: i, bytes: option.unwrap().toU8a() });
    });

    const accountTreeRootOption =
      await apiAt.query.confidentialAssets.accountCurveTreeRoots(blockNumber);
    if (accountTreeRootOption.isNone) {
      throw new Error(
        'Account tree root not found for the specified block. Cannot proceed with proof generation.',
      );
    }
    // The stored record is { root, timestamp }: only the root
    const root = accountTreeRootOption.unwrap().root.toU8a();

    return {
      leafIndex: currentLeafIndex,
      treeHeight,
      blockNumber,
      leaves,
      nodes,
      root,
    };
  } finally {
    builder.free();
  }
}

/**
 * Result from getting asset curve tree state
 */
export interface AssetCurveTreeState {
  /**
   * Asset tree root
   */
  root: Uint8Array;
  /**
   * Block number of the last update
   */
  blockNumber: number;
  /**
   * Block hash of the last update
   */
  blockHash: string;
}

/**
 * Get the current state of the asset curve tree (root and block info)
 *
 * @param polkadotApi - Polkadot API instance
 * @returns AssetCurveTreeState
 */
export async function getAssetCurveTreeState(
  polkadotApi: ApiPromise,
): Promise<AssetCurveTreeState> {
  // Get the last asset curve tree update block number
  const assetCurveTreeLastUpdate =
    await polkadotApi.query.confidentialAssets.assetCurveTreeLastUpdate();
  const blockNumber = assetCurveTreeLastUpdate.blockNumber.toNumber();
  if (blockNumber === 0) {
    throw new Error(
      'Asset tree has no root yet (no asset registered). Cannot proceed with proof generation.',
    );
  }

  // Get the block hash
  const blockHash = await polkadotApi.rpc.chain.getBlockHash(
    assetCurveTreeLastUpdate.blockNumber,
  );
  const blockHashHex = blockHash.toHex();

  // Get the API at the historical block
  const apiAt = await polkadotApi.at(blockHash);

  // Query the chain for the asset tree root
  const assetTreeRootOption =
    await apiAt.query.confidentialAssets.assetCurveTreeRoots(
      assetCurveTreeLastUpdate.blockNumber,
    );

  if (assetTreeRootOption.isNone) {
    throw new Error(
      'Asset tree root not found for the specified block. Cannot proceed with proof generation.',
    );
  }

  // The stored record is { root, timestamp }: return only the root
  const root = assetTreeRootOption.unwrap().root.toU8a();

  return {
    root,
    blockNumber,
    blockHash: blockHashHex,
  };
}

/**
 * Parameters for building asset leaf path
 */
export interface BuildAssetLeafPathParams {
  /**
   * Current leaf index from state
   */
  currentLeafIndex: bigint;
  /**
   * Polkadot API instance
   */
  polkadotApi: ApiPromise;
  /**
   * Block number (must match the root)
   */
  blockNumber: number;
  /**
   * Block hash to query at (must match the root)
   * If not provided, will be fetched based on blockNumber
   */
  blockHash?: string;
}

/** Reads the leaves and inner nodes `builder` needs, at `apiAt`. */
async function readAssetLeavesAndNodes(
  builder: LeafPathBuilder,
  apiAt: ApiDecoration<'promise'>,
): Promise<Pick<CurveTreePathInputs, 'leaves' | 'nodes'>> {
  // Leaves: minLeafIndex() is inclusive, maxLeafIndex() is exclusive.
  const leafIndices = leafIndexRange(
    builder.minLeafIndex(),
    builder.maxLeafIndex(),
  );
  const leafOptions =
    await apiAt.query.confidentialAssets.assetLeaves.multi(leafIndices);
  const leaves: CurveTreePathInputs['leaves'] = [];
  leafOptions.forEach((option, i) => {
    if (option.isSome) {
      leaves.push({ index: leafIndices[i], bytes: option.unwrap().toU8a() });
    }
  });

  // Inner nodes, set by their index in nodeLocations()
  const nodeOptions =
    await apiAt.query.confidentialAssets.assetInnerNodes.multi(
      builder.nodeLocations(),
    );
  const nodes: CurveTreePathInputs['nodes'] = [];
  nodeOptions.forEach((option, i) => {
    if (option.isSome) nodes.push({ index: i, bytes: option.unwrap().toU8a() });
  });
  return { leaves, nodes };
}

/**
 * Read the asset curve tree data a leaf path (without root) needs, at a specific block. Building
 * the path (`AssetLeafPathBuilder.buildLeafPath`) is left to the caller: the app builds it in
 * the DART worker (`DartApi.assetLeafPath`), see `readAccountLeafPathInputs`.
 */
export async function readAssetLeafPathInputs(
  params: BuildAssetLeafPathParams,
): Promise<CurveTreePathInputs> {
  const { currentLeafIndex, polkadotApi, blockNumber } = params;
  let { blockHash } = params;

  if (!blockHash) {
    const hash = await polkadotApi.rpc.chain.getBlockHash(blockNumber);
    blockHash = hash.toHex();
  }
  const apiAt = await polkadotApi.at(blockHash);
  // The height must be read at the same block as the leaves and nodes
  const treeHeight = (
    await apiAt.query.confidentialAssets.assetCurveTreeHeight()
  ).toNumber();

  const builder = new AssetLeafPathBuilder(
    currentLeafIndex,
    treeHeight,
    blockNumber,
  );
  try {
    const { leaves, nodes } = await readAssetLeavesAndNodes(builder, apiAt);
    return {
      leafIndex: currentLeafIndex,
      treeHeight,
      blockNumber,
      leaves,
      nodes,
    };
  } finally {
    builder.free();
  }
}
