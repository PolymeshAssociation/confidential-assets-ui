/**
 * The library objects of one settlement leg, built from the asset as the chain holds it now.
 * The settlement provider's three flows that build legs (create, settle instantly, draft) call
 * it per leg and keep their own loop. Keyless.
 */

import type { AssetDetails } from '@/types/asset';
import { AccountPublicKeys, AssetState } from '@polymesh/dart-wasm';

/** A leg as the transfer forms give it: the asset and both parties' public keys (`0x` hex). */
export interface LegKeysInput {
  assetId: string;
  sender: { accountPublicKey: string; encryptionPublicKey: string };
  receiver: { accountPublicKey: string; encryptionPublicKey: string };
}

export interface LegInput {
  assetDetails: AssetDetails;
  assetState: AssetState;
  senderPublicKeys: AccountPublicKeys;
  receiverPublicKeys: AccountPublicKeys;
}

/**
 * Reads the asset fresh, checks it (found, not frozen, has keys) and builds the leg's
 * `AssetState` and the two parties' `AccountPublicKeys`. Each object goes onto `owned` as soon
 * as it is made, so the caller frees it even when a later step throws.
 *
 * The read bypasses the cache: the issuer can freeze the asset, rotate its keys
 * (`updateAssetKeys`) or change its mediators at any time. With a stale frozen flag the library
 * would refuse to build on the frozen leaf, or the chain would refuse the proof (InvalidProof);
 * stale keys would cost a full proof generation before the chain refuses it.
 *
 * @throws Error when the asset is not found, is frozen, or has no keys on chain
 */
export async function buildLegInput(
  leg: LegKeysInput,
  getAssetDetails: (
    assetId: string,
    forceRefresh?: boolean,
  ) => Promise<AssetDetails | null>,
  owned: { free(): void }[],
): Promise<LegInput> {
  const assetDetails = await getAssetDetails(leg.assetId, true);
  if (!assetDetails) {
    throw new Error(`Asset details not found for asset ID: ${leg.assetId}`);
  }
  if (assetDetails.frozen) {
    throw new Error(
      `Asset ${leg.assetId} is frozen. Settlements cannot be created for a frozen asset.`,
    );
  }
  if (!assetDetails.assetKeysRaw) {
    throw new Error(
      `Asset ${leg.assetId} has no keys on chain, so a settlement leg cannot be built for it.`,
    );
  }

  // `assetKeysRaw` is the unwrapped `confidentialAssets.keys(assetId)` value.
  const assetState = new AssetState(
    parseInt(leg.assetId, 10),
    assetDetails.assetKeysRaw.toU8a(),
    assetDetails.frozen,
  );
  owned.push(assetState);
  const senderPublicKeys = new AccountPublicKeys(leg.sender);
  owned.push(senderPublicKeys);
  const receiverPublicKeys = new AccountPublicKeys(leg.receiver);
  owned.push(receiverPublicKeys);
  return { assetDetails, assetState, senderPublicKeys, receiverPublicKeys };
}
