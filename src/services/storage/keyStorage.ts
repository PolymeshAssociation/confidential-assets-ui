/**
 * Local Storage Key Management Service
 *
 * Manages DART confidential key storage in browser localStorage.
 * Uses account public key as the unique identifier.
 */

import { renameKeyFile } from '@/services/confidential/keyManager';
import type { AnyConfidentialKeyRecord } from '@/types/storage';
import { KEY_RECORD_PREFIX, keyRecordKey } from './keys';
import { isStoredKeyRecord } from './keyValidation';
import { listByPrefix, writeJson } from './localStore';

/**
 * Save DART key to localStorage
 */
export const saveKey = (keyRecord: AnyConfidentialKeyRecord): void => {
  writeJson(keyRecordKey(keyRecord.public.account), keyRecord, {
    onFull: 'throw',
    what: 'confidential key',
  });
};

/**
 * Update an existing key in localStorage
 * Used for password changes or metadata updates
 */
export const updateKey = (keyRecord: AnyConfidentialKeyRecord): void => {
  const storageKey = keyRecordKey(keyRecord.public.account);

  if (!localStorage.getItem(storageKey)) {
    throw new Error('Key not found for update');
  }

  saveKey(keyRecord);
};

/**
 * Get a key from localStorage by account public key
 */
export const getKey = (
  accountPublicKey: string,
): AnyConfidentialKeyRecord | null => {
  const storageKey = keyRecordKey(accountPublicKey);

  try {
    const stored = localStorage.getItem(storageKey);
    if (!stored) {
      return null;
    }

    const record: unknown = JSON.parse(stored);
    return isStoredKeyRecord(record) ? record : null;
  } catch (error) {
    console.error('Failed to retrieve key from localStorage:', error);
    return null;
  }
};

/**
 * Get a key from localStorage by name
 */
export const getKeyByName = (name: string): AnyConfidentialKeyRecord | null => {
  const keys = listKeys();
  return keys.find((k) => k.name === name) || null;
};

/**
 * Delete a key from localStorage by account public key
 */
export const deleteKey = (accountPublicKey: string): boolean => {
  const storageKey = keyRecordKey(accountPublicKey);

  try {
    localStorage.removeItem(storageKey);
    return true;
  } catch (error) {
    console.error('Failed to delete key from localStorage:', error);
    return false;
  }
};

/**
 * Get all stored keys (DART v1 records and legacy ones) by iterating through
 * localStorage. Records that aren't valid are skipped.
 */
export const listKeys = (): AnyConfidentialKeyRecord[] => {
  try {
    return listByPrefix(KEY_RECORD_PREFIX, (stored, key) => {
      try {
        const record: unknown = JSON.parse(stored);
        return isStoredKeyRecord(record) ? record : null;
      } catch {
        console.error(`Skipping unreadable key record ${key}`);
        return null;
      }
    }).map((r) => r.value);
  } catch (error) {
    console.error('Failed to list keys from localStorage:', error);
    return [];
  }
};

/**
 * Update the name of an existing key
 */
export const updateName = (
  accountPublicKey: string,
  newName: string,
): boolean => {
  const key = getKey(accountPublicKey);
  if (!key) {
    return false;
  }

  // Check if new name already exists
  if (getKeyByName(newName)) {
    throw new Error(`Key with name "${newName}" already exists`);
  }

  try {
    // Update the record. A v2 record's key file carries the name too (in
    // clear, so no password is needed): keep them the same for export.
    key.name = newName;
    if (key.version === 2) {
      key.keyFile = renameKeyFile(key.keyFile, newName);
    }
    saveKey(key);

    return true;
  } catch (error) {
    console.error('Failed to update key name:', error);
    return false;
  }
};

/**
 * Check if a key with the given name exists
 */
export const keyExists = (name: string): boolean => {
  return getKeyByName(name) !== null;
};

/**
 * Check if a key with the given public key exists
 */
export const keyExistsByPublicKey = (accountPublicKey: string): boolean => {
  return getKey(accountPublicKey) !== null;
};
