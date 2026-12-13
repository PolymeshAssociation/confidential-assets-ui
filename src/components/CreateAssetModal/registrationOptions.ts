/**
 * Which local keys can be picked as auditors or mediators: only keys registered on chain.
 */

import { isConfirmedUnregistered } from '@/context/confidential-key/keyList';
import type { ConfidentialKey } from '@/context/confidential-key/types';

/** Whether a key can be picked, and the note to show when it can't. */
export function registrationOption(
  key: ConfidentialKey,
  registrationsChecked: boolean,
): { disabled: boolean; reason: string } {
  if (typeof key.registeredDid === 'string') {
    return { disabled: false, reason: '' };
  }
  if (key.registrationCheckFailed) {
    return { disabled: true, reason: 'could not check registration' };
  }
  if (key.registeredDid === null) {
    return { disabled: true, reason: 'not registered on chain' };
  }
  return {
    disabled: true,
    reason: registrationsChecked
      ? 'registration unknown'
      : 'checking registration…',
  };
}

/**
 * Drops from `picked` (encryption public keys) only the keys the chain confirmed are not
 * registered. A key whose lookup failed, or isn't known yet, stays picked.
 */
export function prunePicks(
  picked: readonly string[],
  keys: readonly ConfidentialKey[],
): { kept: string[]; removed: ConfidentialKey[] } {
  const removed: ConfidentialKey[] = [];
  const kept = picked.filter((encryptionKey) => {
    const key = keys.find((k) => k.encryptionPublicKey === encryptionKey);
    if (key && isConfirmedUnregistered(key)) {
      removed.push(key);
      return false;
    }
    return true;
  });
  return { kept, removed };
}
