/**
 * The stored keys as the key context lists them, and which saved selection to restore.
 */

import * as keyStorage from '@/services/storage/keyStorage';
import type { AnyConfidentialKeyRecord } from '@/types/storage';
import type { ConfidentialKey } from './types';

export function toConfidentialKey(
  stored: AnyConfidentialKeyRecord,
  registeredDid?: string | null,
): ConfidentialKey {
  return {
    alias: stored.name,
    publicKey: stored.public.account,
    encryptionPublicKey: stored.public.encryption,
    createdAt: stored.metadata.created,
    account: stored.version === 2 ? stored.account : null,
    legacy: stored.version !== 2,
    registeredDid,
  };
}

/**
 * Reads every stored key (v2 and legacy) synchronously, keeping the registration status known
 * for a key in `previous` (its DID and whether its last lookup failed). Used as the context's initial state, so the keys are there on the
 * first render: the saved selection is restored against them, not against an empty list.
 */
export function readConfidentialKeys(
  previous: readonly ConfidentialKey[] = [],
): ConfidentialKey[] {
  return keyStorage.listKeys().map((stored) => {
    const known = previous.find((k) => k.publicKey === stored.public.account);
    const key = toConfidentialKey(stored, known?.registeredDid);
    // A failed lookup stays marked as failed: it is not "not registered"
    return known?.registrationCheckFailed
      ? { ...key, registrationCheckFailed: true }
      : key;
  });
}

/**
 * The saved selection to restore: the usable key whose public key was saved, or `stale` when
 * the saved key is no longer among them (deleted, or a legacy key) and should be forgotten.
 */
export function savedSelection(
  savedPublicKey: string | null,
  usableKeys: readonly ConfidentialKey[],
): { key?: ConfidentialKey; stale: boolean } {
  if (!savedPublicKey) return { stale: false };
  const key = usableKeys.find(
    (k) => k.publicKey === savedPublicKey && !k.legacy,
  );
  return key ? { key, stale: false } : { stale: true };
}

/**
 * The keys in display order: by name (case-insensitive, numbers in natural order), then by
 * creation time, then by public key, so the order is stable across reloads whatever order
 * `localStorage` returns them in. Returns a new array.
 */
export function sortKeysForDisplay(
  keys: readonly ConfidentialKey[],
): ConfidentialKey[] {
  return [...keys].sort(
    (a, b) =>
      a.alias.localeCompare(b.alias, undefined, {
        sensitivity: 'base',
        numeric: true,
      }) ||
      a.createdAt - b.createdAt ||
      (a.publicKey < b.publicKey ? -1 : a.publicKey > b.publicKey ? 1 : 0),
  );
}

/** The outcome of one key's registration lookup. */
export type RegistrationLookup =
  | { publicKey: string; registeredDid: string | null }
  | { publicKey: string; failed: true };

/**
 * Applies registration lookups to a key, matched by public key. A successful lookup sets the
 * status; a failed one keeps the status known before and marks the check as failed, so an RPC
 * error is never taken for "not registered".
 */
export function mergeRegistration(
  key: ConfidentialKey,
  lookups: readonly RegistrationLookup[],
): ConfidentialKey {
  const lookup = lookups.find((l) => l.publicKey === key.publicKey);
  if (!lookup) return key;
  if ('failed' in lookup) return { ...key, registrationCheckFailed: true };
  return {
    ...key,
    registeredDid: lookup.registeredDid,
    registrationCheckFailed: false,
  };
}

/** True only when the chain confirmed that the key is not registered. */
export function isConfirmedUnregistered(key: ConfidentialKey): boolean {
  return key.registeredDid === null && !key.registrationCheckFailed;
}
