/**
 * What anyone can read about the confidential curve trees, without a key.
 *
 * Every value is public storage of the confidential assets pallet, read at the finalized block
 * (`readFinalizedBlock`):
 * - `confidentialAssets.nextAccountLeafIndex`: how many leaves the account tree has (each
 *   account state update adds one);
 * - `confidentialAssets.lastCommittedAccountLeafIndex`: the last leaf the tree has committed;
 * - `confidentialAssets.accountCurveTreeHeight` and `accountCurveTreeLastUpdate`;
 * - `confidentialAssets.nextAssetId`: how many assets exist (IDs start at 0);
 * - `confidentialAssets.assetCurveTreeHeight` and `assetCurveTreeLastUpdate`.
 *
 * Plain numbers and decimal strings only: the result goes into React state.
 */

import type { ApiPromise } from '@polkadot/api';
import { readFinalizedBlock } from './finalizedBlock';

export interface TreeSizes {
  /** The finalized block the values were read at. */
  atBlock: number;
  account: {
    /** `nextAccountLeafIndex`, as a decimal string. */
    leaves: string;
    /** `lastCommittedAccountLeafIndex`, as a decimal string. */
    lastCommittedLeaf: string;
    height: number;
    /** The block of the tree's last update. */
    lastUpdateBlock: number;
  };
  asset: {
    /** `nextAssetId`: assets created so far. */
    assets: number;
    height: number;
    lastUpdateBlock: number;
  };
}

/** The account and asset trees' public sizes at the finalized block. */
export async function readTreeSizes(api: ApiPromise): Promise<TreeSizes> {
  const finalized = await readFinalizedBlock(api);
  const at = await api.at(finalized.hash);
  const q = at.query.confidentialAssets;
  const [
    nextLeaf,
    lastCommitted,
    accountHeight,
    accountUpdate,
    nextAssetId,
    assetHeight,
    assetUpdate,
  ] = await Promise.all([
    q.nextAccountLeafIndex(),
    q.lastCommittedAccountLeafIndex(),
    q.accountCurveTreeHeight(),
    q.accountCurveTreeLastUpdate(),
    q.nextAssetId(),
    q.assetCurveTreeHeight(),
    q.assetCurveTreeLastUpdate(),
  ]);
  return {
    atBlock: finalized.number,
    account: {
      leaves: nextLeaf.toString(),
      lastCommittedLeaf: lastCommitted.toString(),
      height: accountHeight.toNumber(),
      lastUpdateBlock: accountUpdate.blockNumber.toNumber(),
    },
    asset: {
      assets: nextAssetId.toNumber(),
      height: assetHeight.toNumber(),
      lastUpdateBlock: assetUpdate.blockNumber.toNumber(),
    },
  };
}
