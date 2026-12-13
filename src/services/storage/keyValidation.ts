/**
 * Validation utilities for confidential key storage
 */

import type {
  AnyConfidentialKeyRecord,
  ConfidentialKeyRecordV2,
  LegacyConfidentialKeyRecord,
} from '@/types/storage';
import { isValidAccountIndex } from '@/workers/dartProtocol';

type Loose = Record<string, unknown>;

function isObject(value: unknown): value is Loose {
  return value !== null && typeof value === 'object';
}

function hasPublicKeys(record: Loose): boolean {
  const pub = record.public;
  return (
    isObject(pub) &&
    typeof pub.account === 'string' &&
    typeof pub.encryption === 'string' &&
    pub.account.startsWith('0x') &&
    pub.encryption.startsWith('0x')
  );
}

function hasCommonFields(record: Loose): boolean {
  return (
    typeof record.name === 'string' &&
    hasPublicKeys(record) &&
    isObject(record.metadata) &&
    typeof record.metadata.created === 'number'
  );
}

/**
 * True for a key record stored before DART v1 (version 1, an encrypted v0.1
 * seed). DART v1 can't use these keys.
 */
export function isLegacyKeyRecord(
  data: unknown,
): data is LegacyConfidentialKeyRecord {
  if (!isObject(data) || data.version !== 1 || !hasCommonFields(data)) {
    return false;
  }
  const priv = data.private;
  return (
    isObject(priv) &&
    priv.format === 'seed-hex' &&
    typeof priv.data === 'string'
  );
}

/** True for a DART v1 key record (version 2, holding a DART key file). */
export function isKeyRecordV2(data: unknown): data is ConfidentialKeyRecordV2 {
  if (!isObject(data) || data.version !== 2 || !hasCommonFields(data)) {
    return false;
  }
  const account = data.account;
  const accountOk = account === null || isValidAccountIndex(account);
  return typeof data.keyFile === 'string' && accountOk;
}

/** True for any record this app can list: a v2 record or a legacy one. */
export function isStoredKeyRecord(
  data: unknown,
): data is AnyConfidentialKeyRecord {
  return isKeyRecordV2(data) || isLegacyKeyRecord(data);
}
