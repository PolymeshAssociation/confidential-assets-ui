/**
 * The two chain checks of a typed account key, without React: is it a registered account (and
 * what is its encryption key), and is it registered for an asset. Each reports its states
 * through `set`, and drops the answer of a check that a later one overtook (`isCurrent`), so a
 * slow reply for an earlier key or asset never overwrites a newer one.
 */

import { isHex32, with0x, without0x } from '@/utils/hex';
import type { ChainQuery } from './chainBlock';
import {
  readAccountEncryptionKey,
  readIsRegisteredForAsset,
} from './chainReads';

/** What the key check shows: the encryption key once found, else an error line or nothing. */
export interface AccountKeyState {
  encryptionKey: string;
  isValidating: boolean;
  error: string;
}

/** The two lines that name the account (the dialog may name the party). */
export interface AccountKeyMessages {
  notRegistered: string;
  failed: string;
}

/**
 * Checks `accountKey` (spaces at the ends ignored, `0x` optional): its form, then its
 * encryption key on chain. Empty is no error. `set` takes the states in order; nothing is set
 * once `isCurrent()` is false.
 */
export async function checkAccountKey({
  api,
  accountKey,
  messages,
  isCurrent,
  set,
}: {
  api: ChainQuery | null;
  accountKey: string;
  messages: AccountKeyMessages;
  isCurrent: () => boolean;
  set: (state: AccountKeyState) => void;
}): Promise<void> {
  const trimmedKey = accountKey.trim();
  const show = (state: Partial<AccountKeyState>) =>
    set({ encryptionKey: '', isValidating: false, error: '', ...state });

  // Only a key of exactly 64 hex characters (32 bytes) is looked up.
  const cleanKey = without0x(trimmedKey);
  if (cleanKey.length === 0) return show({});
  if (cleanKey.length !== 64) {
    return show({ error: 'Account key must be exactly 64 hex characters' });
  }
  if (!isHex32(`0x${cleanKey}`)) return show({ error: 'Invalid hex format' });
  if (!api) return show({ error: 'API not connected' });

  show({ isValidating: true });
  try {
    const encryptionKey = await readAccountEncryptionKey(
      api,
      with0x(trimmedKey),
    );
    if (!isCurrent()) return;
    show(
      encryptionKey === null
        ? { error: messages.notRegistered }
        : { encryptionKey },
    );
  } catch (err) {
    console.error('[accountKeyCheck] Validation error:', err);
    if (isCurrent()) show({ error: messages.failed });
  }
}

/** Where a registration check stands. */
export type AssetRegistrationStatus =
  | 'idle'
  | 'checking'
  | 'registered'
  | 'not-registered'
  | 'failed';

/**
 * Checks whether `accountKey` (`0x` optional) is registered for `assetId` (decimal). Nothing
 * to check (a missing input, an asset ID that is not a number) is `idle`.
 */
export async function checkAssetRegistration({
  api,
  accountKey,
  assetId,
  isCurrent,
  set,
}: {
  api: ChainQuery | null;
  accountKey: string;
  assetId: string;
  isCurrent: () => boolean;
  set: (status: AssetRegistrationStatus) => void;
}): Promise<void> {
  if (!accountKey || !assetId || !api || !/^\d+$/.test(assetId)) {
    return set('idle');
  }
  set('checking');
  try {
    const registered = await readIsRegisteredForAsset(
      api,
      with0x(accountKey),
      parseInt(assetId, 10),
    );
    if (isCurrent()) set(registered ? 'registered' : 'not-registered');
  } catch (err) {
    console.error('[accountKeyCheck] Failed to check registration:', err);
    if (isCurrent()) set('failed');
  }
}
