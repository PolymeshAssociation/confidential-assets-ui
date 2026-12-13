/**
 * Which assets name a key as auditor or mediator, and the bounds of a key-holder decryption.
 *
 * Read from public chain storage: `confidentialAssets.keys(assetId)` (an `AssetState`'s keys:
 * `mediators`, account public key to encryption public key, and `encKeys`, the auditors' and the
 * mediators' encryption public keys together), `confidentialAssets.details(assetId)` (the total
 * supply) and `confidentialAssets.nextAssetId`. Which keys audit or mediate an asset is public.
 *
 * A key is a mediator of an asset when its account public key is in `mediators`, and an auditor
 * when its encryption public key is in `encKeys` and its account key is not in `mediators`.
 *
 * `maxAmount` bound: `tryDecryptAsMediatorOrAuditor` searches the leg amount up to `maxAmount`,
 * so its time grows with the bound, and a leg over it fails (`AmountMismatch`). The bound used
 * here is the largest total supply among the assets whose keys include the account. A valid leg
 * can't move more than its asset's supply at the time it executes. This assumes the supply has
 * not shrunk since the leg was created: as far as this app knows the pallet has no burn, but that
 * is not verified here. A leg over the bound fails to decrypt rather than being hidden.
 *
 * The bound comes from the assets whose keys include the account *now*. A key rotated out of
 * asset B, but still in the keys of a smaller asset A, gets A's supply as its bound, so B's
 * older legs above it fail with `AmountMismatch`.
 *
 * `maxAssetId` bound: `nextAssetId - 1`. For a hidden asset ID the library first searches the
 * asset ID in `[0, maxAssetId]`; a key that can't read the leg fails there, so this bound sets
 * the cost of every leg the key can't read.
 */

import type { KeyHolderRole } from '@/types/roles';
import { normalizeHexKey } from '@/utils/hex';
import type { ApiPromise } from '@polkadot/api';
import type { DecodedAssetKeys } from './assetKeys';
import { auditorKeysOf, decodeAssetKeys } from './assetKeys';
import { apiAtOrLatest } from './chainBlock';
import type { LegDecryptBounds } from './settlement/decryptSettlement';

/**
 * The bound used when no supply can be read: the chain query failed, or the account is in no
 * asset's current keys (e.g. it was rotated out, but can still read older legs). `null` means
 * unbounded: the library searches its whole amount range, which is slower but never hides a
 * leg the key can read.
 */
export const FALLBACK_DECRYPT_MAX_AMOUNT: bigint | null = null;

export interface AssetKeyHexes extends DecodedAssetKeys {
  assetId: number;
}

export interface KeyHolderAsset {
  assetId: number;
  role: KeyHolderRole;
  /** `details(assetId).totalSupply`; `null` when the asset has no details. */
  totalSupply: bigint | null;
}

export interface KeyHolderKeys {
  accountPublicKey: string;
  encryptionPublicKey: string;
}

/** The largest of the supplies, or `null` for none. */
export function largestSupply(
  supplies: readonly (bigint | string | null | undefined)[],
): bigint | null {
  let max: bigint | null = null;
  for (const supply of supplies) {
    if (supply === null || supply === undefined) continue;
    const value = BigInt(supply);
    if (max === null || value > max) max = value;
  }
  return max;
}

/** The role the account has in each asset that names it, in the assets' order. */
export function keyHolderRoles(
  assets: readonly AssetKeyHexes[],
  accountPublicKey: string,
  encryptionPublicKey: string,
): { assetId: number; role: KeyHolderRole }[] {
  const me = normalizeHexKey(accountPublicKey);
  const myEnc = normalizeHexKey(encryptionPublicKey);
  const out: { assetId: number; role: KeyHolderRole }[] = [];
  // No mediator's own encryption key is read here (no RPC): an account that is not a mediator
  // of the asset is an auditor when its key is among `encKeys`.
  for (const a of assets) {
    if (a.mediators.some((k) => normalizeHexKey(k) === me)) {
      out.push({ assetId: a.assetId, role: 'mediator' });
    } else if (auditorKeysOf(a.encKeys, []).includes(myEnc)) {
      out.push({ assetId: a.assetId, role: 'auditor' });
    }
  }
  return out;
}

/** The IDs of the assets whose keys include the account as a mediator or an auditor. */
export function keyHolderAssetIds(
  assets: readonly AssetKeyHexes[],
  accountPublicKey: string,
  encryptionPublicKey: string,
): number[] {
  return keyHolderRoles(assets, accountPublicKey, encryptionPublicKey).map(
    (a) => a.assetId,
  );
}

/** Every asset's auditor and mediator keys (`confidentialAssets.keys.entries()`), at `at` if given. */
export async function readAssetKeys(
  polkadotApi: ApiPromise,
  at?: string,
): Promise<AssetKeyHexes[]> {
  const api = await apiAtOrLatest(polkadotApi, at);
  const entries = await api.query.confidentialAssets.keys.entries();
  const assets: AssetKeyHexes[] = [];
  for (const [storageKey, keysOption] of entries) {
    const keys = decodeAssetKeys(keysOption);
    if (keys) assets.push({ assetId: storageKey.args[0].toNumber(), ...keys });
  }
  return assets.sort((a, b) => a.assetId - b.assetId);
}

async function supplies(
  polkadotApi: ApiPromise,
  assetIds: readonly number[],
): Promise<(bigint | null)[]> {
  if (assetIds.length === 0) return [];
  const details = await polkadotApi.query.confidentialAssets.details.multi([
    ...assetIds,
  ]);
  return details.map((d) =>
    d.isSome ? d.unwrap().totalSupply.toBigInt() : null,
  );
}

/**
 * The assets that name the key now, each with the key's role and the asset's total supply.
 * @throws the chain query's error
 */
export async function queryKeyHolderAssets(
  polkadotApi: ApiPromise,
  keys: KeyHolderKeys,
): Promise<KeyHolderAsset[]> {
  const roles = keyHolderRoles(
    await readAssetKeys(polkadotApi),
    keys.accountPublicKey,
    keys.encryptionPublicKey,
  );
  const totals = await supplies(
    polkadotApi,
    roles.map((r) => r.assetId),
  );
  return roles.map((r, i) => ({ ...r, totalSupply: totals[i] }));
}

/**
 * Reads the bound from chain: `confidentialAssets.keys` for every asset, then
 * `confidentialAssets.details` (total supply) of those the account mediates or audits.
 * Returns `FALLBACK_DECRYPT_MAX_AMOUNT` when no supply can be read; never throws.
 */
export async function queryKeyHolderMaxAmount(
  polkadotApi: ApiPromise,
  accountPublicKey: string,
  encryptionPublicKey: string,
): Promise<bigint | null> {
  try {
    const assetIds = keyHolderAssetIds(
      await readAssetKeys(polkadotApi),
      accountPublicKey,
      encryptionPublicKey,
    );
    if (assetIds.length === 0) return FALLBACK_DECRYPT_MAX_AMOUNT;
    return (
      largestSupply(await supplies(polkadotApi, assetIds)) ??
      FALLBACK_DECRYPT_MAX_AMOUNT
    );
  } catch (err) {
    console.warn(
      '[Settlement] Could not read the decryption bound; decrypting unbounded.',
      err,
    );
    return FALLBACK_DECRYPT_MAX_AMOUNT;
  }
}

/**
 * The largest total supply of any confidential asset on chain (`details.entries()`), or `null`
 * when there is none. The bound for a key that no asset names now.
 * @throws the chain query's error
 */
async function queryLargestSupplyOnChain(
  polkadotApi: ApiPromise,
): Promise<bigint | null> {
  const entries = await polkadotApi.query.confidentialAssets.details.entries();
  return largestSupply(
    entries.map(([, d]) =>
      d.isSome ? d.unwrap().totalSupply.toBigInt() : null,
    ),
  );
}

/**
 * The `supply` bound: the largest total supply among the assets that name the key now; if none
 * names it, the largest total supply of any confidential asset. Never throws: unbounded
 * (`FALLBACK_DECRYPT_MAX_AMOUNT`) when nothing can be read.
 */
export async function querySupplyBound(
  polkadotApi: ApiPromise,
  keys: KeyHolderKeys,
): Promise<bigint | null> {
  try {
    const mine = await queryKeyHolderAssets(polkadotApi, keys);
    const own = largestSupply(mine.map((a) => a.totalSupply));
    if (own !== null) return own;
    return (
      (await queryLargestSupplyOnChain(polkadotApi)) ??
      FALLBACK_DECRYPT_MAX_AMOUNT
    );
  } catch (err) {
    console.warn(
      '[Oversight] Could not read the supply bound; decrypting unbounded.',
      err,
    );
    return FALLBACK_DECRYPT_MAX_AMOUNT;
  }
}

/**
 * The largest asset ID on chain (`nextAssetId - 1`), at `at` if given, or `null` if unknown or
 * none. Passing it as `maxAssetId` makes a key-holder decryption of a leg the key can't read
 * much faster (measured on the dev chain with 13 assets: about 8 ms without, under 1 ms with).
 */
export async function queryMaxAssetId(
  polkadotApi: ApiPromise,
  at?: string,
): Promise<number | null> {
  try {
    const api = await apiAtOrLatest(polkadotApi, at);
    const next = (await api.query.confidentialAssets.nextAssetId()).toNumber();
    return next > 0 ? next - 1 : null;
  } catch (err) {
    console.warn('[Settlement] Could not read nextAssetId.', err);
    return null;
  }
}

/** Both decryption bounds for this account; never throws. */
export async function queryKeyHolderBounds(
  polkadotApi: ApiPromise,
  accountPublicKey: string,
  encryptionPublicKey: string,
): Promise<LegDecryptBounds> {
  const [maxAmount, maxAssetId] = await Promise.all([
    queryKeyHolderMaxAmount(polkadotApi, accountPublicKey, encryptionPublicKey),
    queryMaxAssetId(polkadotApi),
  ]);
  return { maxAmount, maxAssetId };
}
