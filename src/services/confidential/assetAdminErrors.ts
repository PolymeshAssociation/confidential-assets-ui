/**
 * Refusals of the asset administration calls (`setAssetFrozen`, `updateAssetKeys`).
 */

import {
  ChainRefusedError,
  refusedDispatchError,
} from '@/services/transaction/outcome';
import type { ApiPromise } from '@polkadot/api';

/** The chain refused an asset administration call in a block. The fee was paid; nothing changed. */
export class AssetAdminRefusedError extends ChainRefusedError {
  /** `dispatchError`: the name, e.g. 'NotAssetOwner'; from `refusedDispatchError`, never from a message. */
  constructor(dispatchError: string, cause: unknown) {
    super(
      `The chain refused this with confidentialAssets.${dispatchError}. Nothing changed; the fee was paid.`,
      { section: 'confidentialAssets', name: dispatchError },
      cause,
    );
    this.name = 'AssetAdminRefusedError';
  }
}

/**
 * `err` as an `AssetAdminRefusedError` when it is a `confidentialAssets` module error the chain
 * gave in a block; `err` itself otherwise (never sent, lost, another module, not a
 * `TransactionError`).
 */
export function asAssetAdminRefusal(
  err: unknown,
  polkadotApi: ApiPromise,
): unknown {
  const refused = refusedDispatchError(err, polkadotApi);
  if (refused?.section === 'confidentialAssets') {
    return new AssetAdminRefusedError(refused.name, err);
  }
  return err;
}
