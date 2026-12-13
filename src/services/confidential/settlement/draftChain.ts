/**
 * How long a proof's curve tree root is accepted, read for the settlement draft services. (The
 * settlement's status is `readSettlementStatus` in `chainReads.ts`.)
 *
 * `confidentialAssets.assetCurveTreeRoots(block)` and `accountCurveTreeRoots(block)` are
 * `Option<{ root, timestamp }>`; the storage doc: "Proofs select a root by block number; roots are
 * accepted only while younger than" `maxAssetCurveTreeRootAge` (24 h on the dev chain) or
 * `maxAccountCurveTreeRootAge` (48 h). A settlement proof names an asset tree root; a party's
 * sender or receiver proof an account tree root.
 */

import type { ApiPromise } from '@polkadot/api';
import { apiAtOrLatest } from '../chainBlock';

export type CurveTree = 'asset' | 'account';

/**
 * The chain time (ms) after which a proof on `tree`'s root at `rootBlock` is refused: the root's
 * timestamp plus the tree's maximum root age. `null` when the root is absent at `at` (pruned, or
 * its block is above `at`).
 */
export async function rootExpiresAt(params: {
  polkadotApi: ApiPromise;
  tree: CurveTree;
  rootBlock: number;
  /** Block hash to read at; default the best head. */
  at?: string;
}): Promise<bigint | null> {
  const { polkadotApi, tree, rootBlock, at } = params;
  const api = await apiAtOrLatest(polkadotApi, at);
  const consts = polkadotApi.consts.confidentialAssets;
  const [root, maxAge] =
    tree === 'asset'
      ? [
          await api.query.confidentialAssets.assetCurveTreeRoots(rootBlock),
          consts.maxAssetCurveTreeRootAge.toBigInt(),
        ]
      : [
          await api.query.confidentialAssets.accountCurveTreeRoots(rootBlock),
          consts.maxAccountCurveTreeRootAge.toBigInt(),
        ];
  if (root.isNone) return null;
  return root.unwrap().timestamp.timestamp.toBigInt() + maxAge;
}
