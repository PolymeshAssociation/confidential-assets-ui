/**
 * One reader per `confidentialAssets` storage item that several services read. Each takes the
 * API at the block the caller chose (`apiAtBest`, `api.at(finalized.hash)`, or the API itself
 * for the latest block) and returns plain values. Reads only.
 */

import type { ApiPromise } from '@polkadot/api';
import type { ChainQuery } from './chainBlock';
import { apiAtOrLatest } from './chainBlock';

/** `settlementState(ref)` as its variant name (`Finalized`, …), or `absent`. */
export async function readSettlementStatus(params: {
  polkadotApi: ApiPromise;
  settlementRef: string;
  /** Block hash to read at; default the latest block. */
  at?: string;
}): Promise<'absent' | string> {
  const { polkadotApi, settlementRef, at } = params;
  const api = await apiAtOrLatest(polkadotApi, at);
  const state =
    await api.query.confidentialAssets.settlementState(settlementRef);
  return state.isNone ? 'absent' : state.unwrap().type.toString();
}

/**
 * `settlementLegs(ref, legId)`: the storage value's SCALE encoding (length prefix + payload), a
 * copy owning its buffer; `null` when the leg is not on chain.
 */
export async function readLegBytes(
  q: ChainQuery,
  settlementId: string,
  legId: number,
): Promise<Uint8Array | null> {
  const leg = await q.query.confidentialAssets.settlementLegs(
    settlementId,
    legId,
  );
  return leg.isNone ? null : leg.unwrap().toU8a().slice();
}

/** `accountDid(account)` as `0x` hex; `null` when the account has no identity. */
export async function readAccountDid(
  q: ChainQuery,
  accountPublicKey: string,
): Promise<string | null> {
  const did = await q.query.confidentialAssets.accountDid(accountPublicKey);
  return did.isSome ? did.unwrap().toHex() : null;
}

/** `accountAssetRegistrations(account, assetId)`: whether the account is registered for it. */
export async function readIsRegisteredForAsset(
  q: ChainQuery,
  accountPublicKey: string,
  assetId: number,
): Promise<boolean> {
  const registered = await q.query.confidentialAssets.accountAssetRegistrations(
    accountPublicKey,
    assetId,
  );
  return registered.isTrue;
}

/** `accountEncryptionKey(account)` as `0x` hex; `null` when the account has none. */
export async function readAccountEncryptionKey(
  q: ChainQuery,
  accountPublicKey: string,
): Promise<string | null> {
  const key =
    await q.query.confidentialAssets.accountEncryptionKey(accountPublicKey);
  return key.isSome ? key.unwrap().toHex() : null;
}
