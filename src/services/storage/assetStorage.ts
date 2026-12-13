/**
 * Asset Storage Service
 *
 * Manages account asset states in localStorage, per network: a state is saved under the
 * genesis hash of the chain it belongs to (`accountStateKey`), so that one browser used with
 * two chains (a dev chain and testnet) never mixes their states.
 *
 * The functions below read and write the states of the network bound with `bindStateChain`:
 * the chain the app is connected to. The app connects to one chain per page load
 * (`PolymeshProvider`), and binds it once `migrateLegacyAccountStates` has moved the states of
 * earlier builds (saved with no genesis hash) that this chain shows are its own. Until then,
 * nothing is read and a save throws.
 */

import type { AccountAssetStateRecord } from '@/types/asset';
import {
  ACCOUNT_STATE_PREFIX,
  accountStateKey,
  accountStatesPrefix,
  isAccountStateKeyOf,
  legacyAccountStateKey,
} from './keys';
import {
  listByPrefix,
  readText,
  removeByPrefix,
  writeJson,
} from './localStore';

let stateChain: string | null = null;

/**
 * Sets the network whose states the functions below read and write: the connected chain's
 * genesis hash, or `null` (no chain: nothing is read, a save throws).
 */
export function bindStateChain(genesisHash: string | null): void {
  stateChain = genesisHash;
}

function parseStateRecord(
  stored: string,
  key: string,
): AccountAssetStateRecord | null {
  try {
    return JSON.parse(stored) as AccountAssetStateRecord;
  } catch (error) {
    // One corrupt entry must not hide the others.
    console.error('Skipping unreadable account asset state', key, error);
    return null;
  }
}

/**
 * Save account asset state. Call it after every commit, discard or `setLeafIndex`, with the
 * state's new `toBytes()` (see `settleRecord` / `stateRecord` in services/confidential/helpers).
 * @throws when no chain is bound, or the write fails (e.g. storage is full)
 */
export const saveAccountAssetState = (state: AccountAssetStateRecord): void => {
  if (stateChain === null) {
    throw new Error(
      'Failed to save account asset state: not connected to a chain.',
    );
  }
  writeJson(
    accountStateKey(stateChain, state.accountPublicKey, state.assetId),
    state,
    { onFull: 'throw', what: 'account asset state' },
  );
};

/**
 * Get account asset state
 */
export const getAccountAssetState = (
  accountPublicKey: string,
  assetId: string,
): AccountAssetStateRecord | null => {
  if (stateChain === null) return null;
  const storageKey = accountStateKey(stateChain, accountPublicKey, assetId);

  try {
    const stored = localStorage.getItem(storageKey);
    if (!stored) {
      return null;
    }

    return JSON.parse(stored) as AccountAssetStateRecord;
  } catch (error) {
    console.error('Failed to retrieve account asset state:', error);
    return null;
  }
};

/**
 * Delete account asset state
 */
export const deleteAccountAssetState = (
  accountPublicKey: string,
  assetId: string,
): boolean => {
  if (stateChain === null) return false;
  const storageKey = accountStateKey(stateChain, accountPublicKey, assetId);

  try {
    localStorage.removeItem(storageKey);
    return true;
  } catch (error) {
    console.error('Failed to delete account asset state:', error);
    return false;
  }
};

/**
 * List all account asset states for a specific account
 */
export const listAccountAssetStates = (
  accountPublicKey: string,
): AccountAssetStateRecord[] => {
  if (stateChain === null) return [];
  try {
    return listByPrefix(
      accountStatesPrefix(stateChain, accountPublicKey),
      parseStateRecord,
    ).map((r) => r.value);
  } catch (error) {
    console.error('Failed to list account asset states:', error);
    return [];
  }
};

/**
 * Removes every account asset state of an account: every asset, every network, and the states
 * earlier builds saved with no genesis hash (key deletion).
 * @returns how many were removed
 */
export function deleteAccountAssetStatesOfAccount(
  accountPublicKey: string,
): number {
  return removeByPrefix(ACCOUNT_STATE_PREFIX, (key) =>
    isAccountStateKeyOf(key, accountPublicKey),
  );
}

// ============================================================================
// States saved by earlier builds (no genesis hash)
// ============================================================================

/** A state saved by an earlier build, under `legacyAccountStateKey`. */
export interface LegacyAccountAssetState {
  key: string;
  /** The stored text, copied as it is. */
  raw: string;
  record: AccountAssetStateRecord;
}

/**
 * Every state saved under a key with no genesis hash: a record whose own account and asset
 * give its key. Unreadable entries are skipped.
 * @throws a storage error
 */
export function listLegacyAccountAssetStates(): LegacyAccountAssetState[] {
  const out: LegacyAccountAssetState[] = [];
  for (const { key, value } of listByPrefix(ACCOUNT_STATE_PREFIX, (raw, k) => {
    let record: AccountAssetStateRecord;
    try {
      record = JSON.parse(raw) as AccountAssetStateRecord;
    } catch {
      return null;
    }
    const legacy =
      !!record &&
      typeof record.accountPublicKey === 'string' &&
      typeof record.assetId === 'string' &&
      k === legacyAccountStateKey(record.accountPublicKey, record.assetId);
    return legacy ? { raw, record } : null;
  })) {
    out.push({ key, ...value });
  }
  return out;
}

/**
 * Copies a legacy state to `genesisHash`'s key, as it is stored, then removes the legacy copy.
 * Changes nothing (`kept`) when that key already holds a state (never overwritten) or when the
 * legacy record is no longer `legacy.raw`.
 * @throws when the copy can't be written (the legacy copy is then kept)
 */
export function adoptLegacyAccountAssetState(
  genesisHash: string,
  legacy: LegacyAccountAssetState,
): 'adopted' | 'kept' {
  const { accountPublicKey, assetId } = legacy.record;
  const target = accountStateKey(genesisHash, accountPublicKey, assetId);
  if (readText(target) !== null || readText(legacy.key) !== legacy.raw) {
    return 'kept';
  }
  localStorage.setItem(target, legacy.raw);
  if (readText(target) !== legacy.raw) return 'kept';
  localStorage.removeItem(legacy.key);
  return 'adopted';
}
