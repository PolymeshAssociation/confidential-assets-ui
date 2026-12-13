/**
 * Nullifier-spent query
 *
 * Tells whether the chain has recorded an account state's nullifier
 * (`AccountAssetState.nullifier()`) in `confidentialAssets.accountStateCommitmentNullifiers`. A
 * recorded nullifier means that state was spent: its commitment is no longer the account's
 * current leaf.
 *
 * The map is `StorageMap<_, Identity, AccountStateNullifier, ()>`, so a key is
 * `twox128("ConfidentialAssets") ‖ twox128("AccountStateCommitmentNullifiers") ‖ nullifier`, with
 * the 32 nullifier bytes in the clear. This service never asks the node about one key. It asks
 * for the whole 16-bit bucket instead: every key under `mapPrefix ‖ nullifier[0..2]`
 * (`nullifierPrefix()`, the first two bytes) through `state_getKeysPaged`, and looks for the full
 * key locally. A node's request log then shows a 2-byte prefix shared by about 1/65 536 of all
 * spent nullifiers, not the nullifier itself, which would tie the session to this state and its
 * future transactions (docs/ACCOUNT_STATE_RECOVERY.md §3.3 "Privacy of lookups", §3.4 item 1).
 *
 * No decoy buckets are added: the node still learns which buckets one client reads.
 */

import { isHex32Lower } from '@/utils/hex';
import type { ApiPromise } from '@polkadot/api';

/** Keys per `state_getKeysPaged` page. */
export const NULLIFIER_BUCKET_PAGE_SIZE = 1000;

/** Thrown when the runtime's nullifier map is not Identity-hashed over 32-byte keys. */
export class NullifierLookupUnsupportedError extends Error {
  constructor(detail: string) {
    super(
      `This chain's nullifier map can't be read by prefix (${detail}), so saved states can't be checked against it.`,
    );
    this.name = 'NullifierLookupUnsupportedError';
  }
}

/** `mapPrefix ‖ nullifier[0..2]`: the storage-key prefix of the nullifier's 16-bit bucket. */
export function nullifierBucketKey(
  mapPrefix: string,
  nullifier: string,
): string {
  return mapPrefix + nullifier.slice(2, 6);
}

/** `mapPrefix ‖ nullifier`: the nullifier's full storage key. Compared locally, never sent. */
export function nullifierStorageKey(
  mapPrefix: string,
  nullifier: string,
): string {
  return mapPrefix + nullifier.slice(2);
}

export interface QueryNullifiersSpentParams {
  polkadotApi: ApiPromise;
  /** As `nullifier()` returns them: 0x + 64 lowercase hex digits. */
  nullifiers: readonly string[];
  /** Block hash to read at (the finalized head). */
  at: string;
}

/**
 * For each nullifier, whether the chain has recorded it at `at`.
 *
 * Reads `confidentialAssets.accountStateCommitmentNullifiers` with one `state_getKeysPaged`
 * per distinct bucket (more only past `NULLIFIER_BUCKET_PAGE_SIZE` keys in one bucket). The
 * buckets are de-duplicated and sorted, so the request order says nothing about which asset
 * each belongs to.
 *
 * @throws NullifierLookupUnsupportedError when the map is not Identity-hashed
 * @throws Error naming the argument for a nullifier that is not 0x + 64 lowercase hex digits
 * @throws the RPC error when the node can't be read
 */
export async function queryNullifiersSpent(
  params: QueryNullifiersSpentParams,
): Promise<Map<string, boolean>> {
  const { polkadotApi, nullifiers, at } = params;
  const query =
    polkadotApi.query.confidentialAssets.accountStateCommitmentNullifiers;

  const type = query.creator.meta.type;
  if (!type.isMap) {
    throw new NullifierLookupUnsupportedError('not a map');
  }
  const hashers = type.asMap.hashers;
  if (hashers.length !== 1 || !hashers[0].isIdentity) {
    throw new NullifierLookupUnsupportedError(
      `hashers ${hashers.map((h) => h.type).join(', ')}`,
    );
  }
  const mapPrefix = query.keyPrefix();

  for (const nullifier of nullifiers) {
    if (!isHex32Lower(nullifier)) {
      throw new Error(
        'nullifiers: expected 0x followed by 64 lowercase hex digits',
      );
    }
  }

  const buckets = [
    ...new Set(nullifiers.map((n) => nullifierBucketKey(mapPrefix, n))),
  ].sort();

  const pages = await Promise.all(
    buckets.map((bucket) => readBucket(polkadotApi, bucket, at)),
  );
  const spent = new Set(pages.flat());

  const result = new Map<string, boolean>();
  for (const nullifier of nullifiers) {
    result.set(nullifier, spent.has(nullifierStorageKey(mapPrefix, nullifier)));
  }
  return result;
}

/** Every key under `bucket` at `at`, as lowercase hex, paging while a page is full. */
async function readBucket(
  polkadotApi: ApiPromise,
  bucket: string,
  at: string,
): Promise<string[]> {
  const keys: string[] = [];
  let startKey: string | undefined;
  for (;;) {
    const page = await polkadotApi.rpc.state.getKeysPaged(
      bucket,
      NULLIFIER_BUCKET_PAGE_SIZE,
      startKey,
      at,
    );
    const hex = page.map((key) => key.toHex());
    keys.push(...hex);
    if (hex.length < NULLIFIER_BUCKET_PAGE_SIZE) return keys;
    startKey = hex[hex.length - 1];
  }
}
