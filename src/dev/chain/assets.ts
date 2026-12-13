/**
 * Confidential asset state read from the dev chain, for chain tests and the guided demo (dev
 * builds only).
 */

import { decodeAssetKeys } from '@/services/confidential/assetKeys';
import { restoreAccountAssetState } from '@/services/confidential/helpers';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import { AssetState } from '@polymesh/dart-wasm';

/**
 * The asset's state as a leg needs it, from the chain, and its mediators' account keys (0x hex).
 * `frozen` replaces the chain's frozen flag when given. The caller frees the state.
 */
export async function readAssetState(
  api: ApiPromise,
  assetId: number,
  frozen?: boolean,
): Promise<{ state: AssetState; mediators: string[] }> {
  const [keys, frozenOnChain] = await Promise.all([
    api.query.confidentialAssets.keys(assetId),
    api.query.confidentialAssets.assetFrozen(assetId),
  ]);
  const raw = keys.unwrap();
  return {
    state: new AssetState(assetId, raw.toU8a(), frozen ?? frozenOnChain.isSome),
    mediators: decodeAssetKeys(keys)!.mediators,
  };
}

/** The balance of a saved account asset state (smallest unit). */
export function savedBalanceOf(record: AccountAssetStateRecord): bigint {
  const state = restoreAccountAssetState(record.stateBytes);
  try {
    return state.balance();
  } finally {
    state.free();
  }
}
