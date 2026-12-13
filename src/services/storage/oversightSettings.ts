/**
 * The largest amount a key-holder decryption searches for (`DecryptOptions.maxAmount`), per
 * network and account: `polymesh_oversight_max_amount_<genesis>_<account>`.
 *
 * - `supply` (the default): the largest total supply of the assets that name the key now; if
 *   none names it, the largest total supply of any confidential asset.
 * - `custom`: the number entered, in the smallest unit (a decimal string).
 * - `none`: unbounded. Never chosen by the app.
 *
 * Holds no secret and nothing decrypted. Removed with the key.
 */

import { MAX_BALANCE } from '@/utils/tokenAmount';
import { OVERSIGHT_MAX_AMOUNT_PREFIX } from './keys';
import { accountScopedStore } from './localStore';

export type MaxAmountMode = 'supply' | 'custom' | 'none';

export interface MaxAmountSetting {
  mode: MaxAmountMode;
  /** `custom` only: a non-negative integer, as a decimal string. */
  custom?: string;
}

export const DEFAULT_MAX_AMOUNT_SETTING: MaxAmountSetting = { mode: 'supply' };

/** A decimal string of a non-negative integer the library takes, or `null`. */
export function parseCustomAmount(text: string): bigint | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const value = BigInt(t);
  return value <= MAX_BALANCE ? value : null;
}

/** Parses a stored setting; `null` (with a warning) for anything malformed. */
export function parseMaxAmountSetting(json: string): MaxAmountSetting | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    console.warn('Dropping an amount limit setting that is not valid JSON.');
    return null;
  }
  const v = value as Partial<MaxAmountSetting> | null;
  if (!v || typeof v !== 'object') {
    console.warn('Dropping a malformed amount limit setting.');
    return null;
  }
  if (v.mode === 'supply' || v.mode === 'none') return { mode: v.mode };
  if (
    v.mode === 'custom' &&
    typeof v.custom === 'string' &&
    parseCustomAmount(v.custom) !== null
  ) {
    return { mode: 'custom', custom: v.custom.trim() };
  }
  console.warn('Dropping a malformed amount limit setting.');
  return null;
}

const listeners = new Set<() => void>();

/** Called whenever a setting is saved or removed. */
export function subscribeMaxAmountSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const store = accountScopedStore<MaxAmountSetting>({
  prefix: OVERSIGHT_MAX_AMOUNT_PREFIX,
  parse: parseMaxAmountSetting,
  what: 'amount limit setting',
});

/** `polymesh_oversight_max_amount_<genesis>_<account>`. */
export const maxAmountStorageKey = store.key;

export function loadMaxAmountSetting(
  genesisHash: string,
  accountPublicKey: string,
): MaxAmountSetting {
  return (
    store.load(genesisHash, accountPublicKey) ?? DEFAULT_MAX_AMOUNT_SETTING
  );
}

export function saveMaxAmountSetting(
  genesisHash: string,
  accountPublicKey: string,
  setting: MaxAmountSetting,
): void {
  store.save(
    genesisHash,
    accountPublicKey,
    setting.mode === 'custom'
      ? { mode: 'custom', custom: setting.custom ?? '' }
      : { mode: setting.mode },
  );
  for (const l of listeners) l();
}

/** Removes the account's setting on every network (key deletion). */
export function deleteMaxAmountSettingsOfAccount(
  accountPublicKey: string,
): void {
  if (store.deleteForAccount(accountPublicKey) > 0) {
    for (const l of listeners) l();
  }
}
