/**
 * Every localStorage key the app's stores write, in one place so that a prefix clash is visible.
 *
 * The strings are what existing browsers hold: changing one orphans the data saved under the old
 * key (there is no migration). `keys.test.ts` pins each one.
 *
 * `polymesh_settlement_` is a prefix of `polymesh_settlement_draft_`. Deleting an account's
 * settlement records can't match a draft: it removes keys under
 * `polymesh_settlement_<genesis>_<account>_`, and a genesis hash (`0x…`) never starts with
 * `draft_`. A prefix of `polymesh_settlement_` alone would match drafts too: never remove by it.
 */

/** `polymesh_confidential_key_<account>`: a key record. */
export const KEY_RECORD_PREFIX = 'polymesh_confidential_key_';

export function keyRecordKey(accountPublicKey: string): string {
  return `${KEY_RECORD_PREFIX}${accountPublicKey}`;
}

/**
 * `polymesh_account_asset_state_<genesis>_<account>_<assetId>`, genesis lower-cased: an account
 * asset state on one network.
 *
 * Earlier builds wrote `polymesh_account_asset_state_<account>_<assetId>`, with no genesis hash
 * (`legacyAccountStateKey`). Such a record is used on a network only once that network's chain
 * shows it is its own (`migrateLegacyAccountStates`).
 */
export const ACCOUNT_STATE_PREFIX = 'polymesh_account_asset_state_';

export function accountStateKey(
  genesisHash: string,
  accountPublicKey: string,
  assetId: string,
): string {
  return `${accountStatesPrefix(genesisHash, accountPublicKey)}${assetId}`;
}

/** The prefix of every account asset state of `accountPublicKey` on one network. */
export function accountStatesPrefix(
  genesisHash: string,
  accountPublicKey: string,
): string {
  return `${ACCOUNT_STATE_PREFIX}${genesisHash.toLowerCase()}_${accountPublicKey}_`;
}

/** `polymesh_account_asset_state_<account>_<assetId>`: a state saved by an earlier build. */
export function legacyAccountStateKey(
  accountPublicKey: string,
  assetId: string,
): string {
  return `${ACCOUNT_STATE_PREFIX}${accountPublicKey}_${assetId}`;
}

/**
 * True for the key of an account asset state of `accountPublicKey`: on any network, or legacy.
 * Asset IDs hold no `_`, so the segment before the last `_` is the account.
 */
export function isAccountStateKeyOf(
  key: string,
  accountPublicKey: string,
): boolean {
  if (!key.startsWith(ACCOUNT_STATE_PREFIX)) return false;
  const segments = key.slice(ACCOUNT_STATE_PREFIX.length).split('_');
  return (
    (segments.length === 2 || segments.length === 3) &&
    segments[segments.length - 2] === accountPublicKey
  );
}

/** `polymesh_settlement_<genesis>_<account>_<settlementId>`: a settlement record. */
export const SETTLEMENT_PREFIX = 'polymesh_settlement_';

export function settlementKey(
  genesisHash: string,
  accountPublicKey: string,
  settlementId: string,
): string {
  return `${SETTLEMENT_PREFIX}${genesisHash}_${accountPublicKey}_${settlementId}`;
}

/** The prefix of every settlement record of `accountPublicKey` on one network. */
export function settlementsPrefix(
  genesisHash: string,
  accountPublicKey: string,
): string {
  return `${SETTLEMENT_PREFIX}${genesisHash}_${accountPublicKey}_`;
}

/**
 * `polymesh_settlement_draft_<genesis>_<ref>`, both lower-cased: a settlement draft record.
 */
export const DRAFT_PREFIX = 'polymesh_settlement_draft_';

export function draftKey(genesisHash: string, settlementRef: string): string {
  return `${DRAFT_PREFIX}${genesisHash.toLowerCase()}_${settlementRef.toLowerCase()}`;
}

/** The prefix of every draft record of one network. */
export function draftsPrefix(genesisHash: string): string {
  return `${DRAFT_PREFIX}${genesisHash.toLowerCase()}_`;
}

/** `polymesh_transfer_scan_<genesis>_<account>`: the last transfer scan. */
export const TRANSFER_SCAN_PREFIX = 'polymesh_transfer_scan_';

/** `polymesh_oversight_scan_<genesis>_<account>`: the last oversight console scan. */
export const OVERSIGHT_SCAN_PREFIX = 'polymesh_oversight_scan_';

/** `polymesh_oversight_max_amount_<genesis>_<account>`: the key-holder decryption bound. */
export const OVERSIGHT_MAX_AMOUNT_PREFIX = 'polymesh_oversight_max_amount_';

/** `<prefix><genesis>_<account>`: the key of a per-network, per-account store. */
export function accountScopedKey(
  prefix: string,
  genesisHash: string,
  accountPublicKey: string,
): string {
  return `${prefix}${genesisHash}_${accountPublicKey}`;
}

/** `polymesh_registration_leaf_<genesis>_<assetId>_<account>`: a saved registration leaf index. */
export const REGISTRATION_LEAF_PREFIX = 'polymesh_registration_leaf_';

export function registrationLeafKey(
  genesisHash: string,
  accountPublicKey: string,
  assetId: string,
): string {
  return `${REGISTRATION_LEAF_PREFIX}${genesisHash}_${assetId}_${accountPublicKey}`;
}

/** The account public key of the selected confidential key. */
export const SELECTED_KEY_STORAGE_KEY = 'polymesh_selected_key_pubkey';
