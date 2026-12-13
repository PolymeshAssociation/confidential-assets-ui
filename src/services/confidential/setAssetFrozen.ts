/**
 * Freezing and unfreezing a confidential asset: `confidentialAssets.setAssetFrozen(assetId,
 * frozen)`.
 *
 * Who may call: Root, or a signed key with call permission whose identity owns the asset
 * (`details(assetId).ownerDid`). No role claim is checked. The chain checks, in order:
 * `BadOrigin`, `AssetMissing`, `NotAssetOwner`, `AssetFrozenByRoot` (a signed caller can neither
 * freeze nor unfreeze an asset Root froze), then `AssetStateInvalid` while it writes the asset's
 * leaf. Calling with the state the asset already has succeeds with no event and no write (the
 * fee is paid).
 *
 * Events: `AssetFrozen { assetId, freezeOrigin }` or `AssetUnfrozen { assetId, unfreezeOrigin }`
 * (the authority that acted), and `AssetStateLeafUpdated { leafIndex = assetId, assetLeaf }`:
 * the freeze flag is committed in the asset's leaf of the asset curve tree.
 *
 * Storage: `assetFrozen(assetId)` is `Some(Issuer | Root)` while frozen, `None` otherwise.
 *
 * Untouched: no proof, no nullifier, no account state; balances, registrations and existing
 * settlements. Transfers in this app hide their asset, so a freeze reaches them through the
 * asset tree: a proof can't be built on a frozen leaf, and a proof built on a root from before
 * the freeze stays valid until that root is older than `maxAssetCurveTreeRootAge`.
 */

import type { TransactionResult } from '@/services/transaction/types';
import { isAssetId } from '@/utils/assetId';
import type { ApiPromise } from '@polkadot/api';
import { asAssetAdminRefusal } from './assetAdminErrors';
import { apiAtBest } from './chainBlock';
import type { ChainRecord } from './chainRecord';
import { envelopeOf, recordOf } from './chainRecord';
import type { CreateAssetParams } from './createAsset';

export type FreezeOrigin = 'Issuer' | 'Root';

export interface AssetFreezeState {
  assetId: string;
  blockHash: string;
  /** null = not frozen. */
  frozenBy: FreezeOrigin | null;
  /** `assetLeaves(assetId)`, 0x hex: the public leaf the freeze flag is committed in. */
  assetLeaf: string | null;
}

/**
 * The asset's freeze state and asset leaf, read at one block (the best head).
 * @throws the chain error: a failed read is never reported as "not frozen"
 */
export async function queryAssetFreeze(
  polkadotApi: ApiPromise,
  assetId: string,
): Promise<AssetFreezeState> {
  const best = await apiAtBest(polkadotApi);
  const { at } = best;
  const [frozen, leaf] = await Promise.all([
    at.query.confidentialAssets.assetFrozen(assetId),
    at.query.confidentialAssets.assetLeaves(assetId),
  ]);
  return {
    assetId,
    blockHash: best.hash,
    frozenBy: frozen.isSome ? frozen.unwrap().type : null,
    assetLeaf: leaf.isSome ? leaf.unwrap().toHex() : null,
  };
}

/**
 * Subscribes to who froze each of `assetIds` (one `assetFrozen.multi` subscription):
 * `onValues` gets, in the order of `assetIds`, the freeze origin or null when not frozen.
 * Resolves with the unsubscribe function; rejects when the subscription fails.
 */
export async function subscribeAssetFreezes(
  polkadotApi: ApiPromise,
  assetIds: readonly string[],
  onValues: (values: (FreezeOrigin | null)[]) => void,
): Promise<() => void> {
  return polkadotApi.query.confidentialAssets.assetFrozen.multi(
    [...assetIds],
    (options) =>
      onValues(options.map((o) => (o.isSome ? o.unwrap().type : null))),
  );
}

/** `maxAssetCurveTreeRootAge` in ms; a number (it is far below 2^53). */
export function assetRootMaxAgeMs(polkadotApi: ApiPromise): number {
  return polkadotApi.consts.confidentialAssets.maxAssetCurveTreeRootAge.toNumber();
}

export interface SetAssetFrozenParams {
  assetId: string;
  frozen: boolean;
  polkadotApi: ApiPromise;
  submitTransaction: CreateAssetParams['submitTransaction'];
}

export interface SetAssetFrozenResult extends TransactionResult {
  /** False when the asset already had this state: the chain accepted it and emitted nothing. */
  changed: boolean;
  /** From `AssetFrozen` / `AssetUnfrozen`; undefined when `changed` is false. */
  origin?: FreezeOrigin;
  /** From `AssetStateLeafUpdated`; undefined when `changed` is false. */
  assetLeaf?: string;
  /** The public record of the call. */
  chainRecord: ChainRecord;
}

/** @throws Error unless `assetId` is a decimal u32 */
export function assertAssetId(assetId: string): void {
  if (!isAssetId(assetId)) {
    throw new Error(`"${assetId}" is not an asset ID.`);
  }
}

/** The new leaf of asset `assetId` from `AssetStateLeafUpdated`, if the events carry one. */
export function assetLeafFromEvents(
  events: TransactionResult['events'],
  polkadotApi: ApiPromise,
  assetId: string,
): string | undefined {
  for (const { event } of events) {
    if (
      polkadotApi.events.confidentialAssets.AssetStateLeafUpdated.is(event) &&
      event.data.leafIndex.toString() === assetId
    ) {
      return event.data.assetLeaf.toHex();
    }
  }
  return undefined;
}

/**
 * Freezes (`frozen: true`) or unfreezes an asset. No pre-check beyond a well-formed asset ID:
 * the view decides whether to offer the action; the chain decides whether to accept it.
 * @throws AssetAdminRefusedError for a refusal in a block; TransactionError otherwise
 */
export async function setConfidentialAssetFrozen(
  params: SetAssetFrozenParams,
): Promise<SetAssetFrozenResult> {
  const { assetId, frozen, polkadotApi, submitTransaction } = params;
  assertAssetId(assetId);
  const tx = polkadotApi.tx.confidentialAssets.setAssetFrozen(assetId, frozen);

  let result: TransactionResult;
  try {
    result = await submitTransaction({
      tx,
      tag: 'confidentialAssets.setAssetFrozen',
    });
  } catch (err) {
    throw asAssetAdminRefusal(err, polkadotApi);
  }

  let origin: FreezeOrigin | undefined;
  for (const { event } of result.events) {
    if (
      frozen &&
      polkadotApi.events.confidentialAssets.AssetFrozen.is(event) &&
      event.data.assetId.toString() === assetId
    ) {
      origin = event.data.freezeOrigin.type;
    }
    if (
      !frozen &&
      polkadotApi.events.confidentialAssets.AssetUnfrozen.is(event) &&
      event.data.assetId.toString() === assetId
    ) {
      origin = event.data.unfreezeOrigin.type;
    }
  }
  const assetLeaf =
    origin === undefined
      ? undefined
      : assetLeafFromEvents(result.events, polkadotApi, assetId);
  const chainRecord = recordOf(
    envelopeOf('setAssetFrozen', result, polkadotApi),
    null,
    [],
    {
      call: 'setAssetFrozen',
      assetId,
      frozen,
      changed: origin !== undefined,
      origin: origin ?? null,
      assetLeaf: assetLeaf ?? null,
    },
  );
  if (origin === undefined) return { ...result, changed: false, chainRecord };
  return { ...result, changed: true, origin, assetLeaf, chainRecord };
}
