/**
 * Leaf paths built on the calling thread, for tests. The app builds them in the DART worker
 * (`DartApi.accountLeafPath`, `DartApi.assetLeafPath`) from the inputs that
 * `readAccountLeafPathInputs` and `readAssetLeafPathInputs` (utils/curveTreeQueries.ts) read.
 */

import type { BuildCurveTreeLeafPathParams } from '@/utils/curveTreeQueries';
import {
  getAssetCurveTreeState,
  readAccountLeafPathInputs,
  readAssetLeafPathInputs,
} from '@/utils/curveTreeQueries';
import { fillPathBuilder } from '@/workers/dartProtocol';
import type {
  AccountLeafPathAndRoot,
  AssetLeafPath,
  AssetLeafPathAndRoot,
} from '@polymesh/dart-wasm';
import {
  AccountLeafPathBuilder,
  AssetLeafPathBuilder,
} from '@polymesh/dart-wasm';

/**
 * An account leaf path with root, at the account tree's last update
 * (`readAccountLeafPathInputs`, then `buildLeafPathWithRoot`).
 */
export async function buildAccountLeafPathWithRoot(
  params: BuildCurveTreeLeafPathParams,
): Promise<AccountLeafPathAndRoot> {
  const inputs = await readAccountLeafPathInputs(params);
  const builder = new AccountLeafPathBuilder(
    inputs.leafIndex,
    inputs.treeHeight,
    inputs.blockNumber,
  );
  try {
    fillPathBuilder(builder, inputs);
    return builder.buildLeafPathWithRoot();
  } finally {
    builder.free();
  }
}

/** An asset leaf path without root (for `addAssetPath`) and with root (for other operations). */
export interface AssetLeafPathResult {
  leafPath: AssetLeafPath;
  leafPathWithRoot: AssetLeafPathAndRoot;
}

/**
 * Both asset leaf paths, at the asset tree's last update (`getAssetCurveTreeState`, then
 * `readAssetLeafPathInputs` at that block).
 */
export async function buildAssetLeafPathWithRoot(
  params: BuildCurveTreeLeafPathParams,
): Promise<AssetLeafPathResult> {
  const { currentLeafIndex, polkadotApi } = params;
  const state = await getAssetCurveTreeState(polkadotApi);
  const inputs = await readAssetLeafPathInputs({
    currentLeafIndex,
    polkadotApi,
    blockNumber: state.blockNumber,
    blockHash: state.blockHash,
  });
  const builder = new AssetLeafPathBuilder(
    inputs.leafIndex,
    inputs.treeHeight,
    inputs.blockNumber,
  );
  try {
    fillPathBuilder(builder, { ...inputs, root: state.root });
    return {
      leafPath: builder.buildLeafPath(),
      leafPathWithRoot: builder.buildLeafPathWithRoot(),
    };
  } finally {
    builder.free();
  }
}
