/**
 * Find the account and identity behind a party's encryption key
 *
 * A decrypted leg names its parties by encryption key. Public chain storage maps that key to
 * the account that registered it, and the account to its identity:
 * - `confidentialAssets.encryptionKeyAccount(encryptionKey)` -> `Option<AccountPublicKey>`;
 * - `confidentialAssets.accountDid(accountPublicKey)` -> `Option<IdentityId>`.
 *
 * Both are read at one block (the best head). No library call and no extrinsic. A lookup sends
 * the full encryption key to the RPC node, which learns which party this user is looking at.
 */

import type { ApiPromise } from '@polkadot/api';
import { apiAtBest } from '../chainBlock';
import { readAccountDid } from '../chainReads';

/** The account and identity that registered an encryption key. */
export interface PartyAccount {
  /** `0x` hex, as the decrypted leg gave it. */
  encryptionKey: string;
  /** `encryptionKeyAccount(encryptionKey)`; null when no account registered the key. */
  accountPublicKey: string | null;
  /** `accountDid(accountPublicKey)`; null when the account has none. */
  did: string | null;
}

/**
 * The account and identity behind `encryptionKey`.
 * @throws the chain error: a failed lookup is never reported as "not registered"
 */
export async function queryPartyAccount(
  polkadotApi: ApiPromise,
  encryptionKey: string,
): Promise<PartyAccount> {
  const { at } = await apiAtBest(polkadotApi);
  const account =
    await at.query.confidentialAssets.encryptionKeyAccount(encryptionKey);
  if (account.isNone) {
    return { encryptionKey, accountPublicKey: null, did: null };
  }
  const accountPublicKey = account.unwrap().toHex();
  return {
    encryptionKey,
    accountPublicKey,
    did: await readAccountDid(at, accountPublicKey),
  };
}
