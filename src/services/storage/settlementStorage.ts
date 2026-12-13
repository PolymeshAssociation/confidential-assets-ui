/**
 * Settlement Storage Service
 *
 * Manages settlement records in localStorage
 * Stores minimal data (settlement ID, role, created date)
 * Additional details should be queried from chain
 */

import type { SettlementRecord, SettlementRole } from '@/types/settlement';
import { settlementKey, settlementsPrefix } from './keys';
import { listByPrefix, writeText } from './localStore';

const SETTLEMENT_ROLES: readonly SettlementRole[] = [
  'sender',
  'receiver',
  'mediator',
  'auditor',
];

// ============================================================================
// (De)serialisation
// ============================================================================

/**
 * JSON for a settlement record. A `bigint` (which `JSON.stringify` refuses) is written as its
 * decimal string.
 */
export function serializeSettlementRecord(record: SettlementRecord): string {
  return JSON.stringify(record, (_key, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value,
  );
}

/**
 * Parses a stored settlement record. Returns `null` (and warns) for anything that isn't a
 * well-formed version 1 record, so that one bad entry can't break the settlement list.
 */
export function parseSettlementRecord(json: string): SettlementRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    console.warn('Dropping a settlement record that is not valid JSON.');
    return null;
  }
  const r = value as Partial<SettlementRecord> | null;
  const valid =
    !!r &&
    typeof r === 'object' &&
    r.version === 1 &&
    typeof r.settlementId === 'string' &&
    /^(0x)?[0-9a-fA-F]{64}$/.test(r.settlementId) &&
    typeof r.accountPublicKey === 'string' &&
    typeof r.genesisHash === 'string' &&
    Array.isArray(r.roles) &&
    r.roles.every((role) => SETTLEMENT_ROLES.includes(role)) &&
    typeof r.createdAt === 'number' &&
    (r.outcomeUnknown === undefined || typeof r.outcomeUnknown === 'boolean');
  if (!valid) {
    console.warn('Dropping a malformed or unsupported settlement record.');
    return null;
  }
  return {
    version: 1,
    settlementId: r.settlementId!,
    accountPublicKey: r.accountPublicKey!,
    genesisHash: r.genesisHash!,
    roles: [...r.roles!],
    createdAt: r.createdAt!,
    ...(r.outcomeUnknown ? { outcomeUnknown: true } : {}),
  };
}

// ============================================================================
// Settlement Record Storage
// ============================================================================

/**
 * Save settlement record
 */
export const saveSettlement = (record: SettlementRecord): void => {
  writeText(
    settlementKey(
      record.genesisHash,
      record.accountPublicKey,
      record.settlementId,
    ),
    serializeSettlementRecord(record),
    { onFull: 'throw', what: 'settlement record' },
  );
};

/**
 * Get settlement record
 */
export const getSettlement = (
  settlementId: string,
  accountPublicKey: string,
  genesisHash: string,
): SettlementRecord | null => {
  const storageKey = settlementKey(genesisHash, accountPublicKey, settlementId);

  try {
    const stored = localStorage.getItem(storageKey);
    if (!stored) {
      return null;
    }

    return parseSettlementRecord(stored);
  } catch (error) {
    console.error('Failed to retrieve settlement record:', error);
    return null;
  }
};

/**
 * Delete settlement record
 */
export const deleteSettlement = (
  settlementId: string,
  accountPublicKey: string,
  genesisHash: string,
): boolean => {
  const storageKey = settlementKey(genesisHash, accountPublicKey, settlementId);

  try {
    localStorage.removeItem(storageKey);
    return true;
  } catch (error) {
    console.error('Failed to delete settlement record:', error);
    return false;
  }
};

/**
 * List all settlement records for a specific account
 * Returns sorted by createdAt (newest first)
 */
export const listSettlementsByAccount = (
  accountPublicKey: string,
  genesisHash: string,
): SettlementRecord[] => {
  let settlements: SettlementRecord[] = [];
  try {
    settlements = listByPrefix(
      settlementsPrefix(genesisHash, accountPublicKey),
      parseSettlementRecord,
    ).map((r) => r.value);
  } catch (error) {
    console.error('Failed to list settlement records:', error);
  }

  // Sort by createdAt descending (newest first)
  return settlements.sort((a, b) => b.createdAt - a.createdAt);
};
