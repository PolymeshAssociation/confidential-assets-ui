/**
 * The public leaf index of an account's registration for an asset, per network, saved on this
 * device so that Activity searches the chain's account leaves for it at most once
 * (`findChainRegistration`, which reads up to 65,536 leaves from the tip down).
 *
 * Safe to store in plain localStorage: the leaf index is public. Anyone can read the chain's
 * account leaves, and the registration's leaf is in the `AccountStateUpdated` event of a public
 * transaction. It holds no key, amount or balance. What it adds on this device is the link
 * between the account's public key (already in the key and state records stored here) and that
 * leaf.
 *
 * A saved index is only a hint: it is used only if the chain's leaf at that index is the
 * commitment derived from the keys, so a wrong or edited value costs one search.
 */

import { REGISTRATION_LEAF_PREFIX, registrationLeafKey } from './keys';
import { readText, removeByPrefix, writeText } from './localStore';

/** The saved leaf index, or `null` (none, or not a whole number). */
export function loadRegistrationLeaf(
  genesisHash: string,
  accountPublicKey: string,
  assetId: string,
): bigint | null {
  // A bare decimal string, not JSON: a u64 does not fit a JSON number.
  const raw = readText(
    registrationLeafKey(genesisHash, accountPublicKey, assetId),
  );
  return raw !== null && /^\d{1,20}$/.test(raw) ? BigInt(raw) : null;
}

export function saveRegistrationLeaf(
  genesisHash: string,
  accountPublicKey: string,
  assetId: string,
  leafIndex: bigint | string,
): void {
  // Only a hint: the next load searches again.
  writeText(
    registrationLeafKey(genesisHash, accountPublicKey, assetId),
    leafIndex.toString(),
    { onFull: 'warn', what: 'registration leaf index' },
  );
}

export function deleteRegistrationLeaf(
  genesisHash: string,
  accountPublicKey: string,
  assetId: string,
): void {
  try {
    localStorage.removeItem(
      registrationLeafKey(genesisHash, accountPublicKey, assetId),
    );
  } catch {
    // Nothing to do: a stale hint is checked before use.
  }
}

/** Removes every saved registration leaf of an account, on every network (key deletion). */
export function deleteRegistrationLeavesOfAccount(
  accountPublicKey: string,
): void {
  removeByPrefix(REGISTRATION_LEAF_PREFIX, `_${accountPublicKey}`);
}
