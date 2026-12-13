/**
 * What the auditor and mediator console's last scan found for an account:
 * `polymesh_oversight_scan_<genesis>_<account>`, the scan cursor and which open legs the key
 * matched, with the key's role and index in each. No asset ID, no amount, no party key, no leg
 * bytes: after a reload the legs are read again from the chain and decrypted after unlock.
 * Removed with the key.
 */

import type { KeyHolderRole } from '@/types/roles';
import { isHex32 } from '@/utils/hex';
import { OVERSIGHT_SCAN_PREFIX } from './keys';
import { accountScopedStore } from './localStore';

export interface StoredOversightLeg {
  settlementId: string;
  legId: number;
  role: KeyHolderRole;
  roleIndex?: number;
}

export interface StoredOversightScan {
  version: 1;
  /** An indexer leg's `createdEventId`: the next indexer scan starts after it. */
  cursor: string | null;
  scannedAt: number;
  legs: StoredOversightLeg[];
}

function validLeg(l: unknown): l is StoredOversightLeg {
  const leg = l as Partial<StoredOversightLeg> | null;
  return (
    !!leg &&
    typeof leg === 'object' &&
    typeof leg.settlementId === 'string' &&
    isHex32(leg.settlementId) &&
    typeof leg.legId === 'number' &&
    Number.isSafeInteger(leg.legId) &&
    leg.legId >= 0 &&
    (leg.role === 'mediator' || leg.role === 'auditor') &&
    (leg.roleIndex === undefined ||
      (typeof leg.roleIndex === 'number' &&
        Number.isSafeInteger(leg.roleIndex) &&
        leg.roleIndex >= 0))
  );
}

/** Only the listed fields, whatever the input holds. */
function cleanLeg(l: StoredOversightLeg): StoredOversightLeg {
  return {
    settlementId: l.settlementId,
    legId: l.legId,
    role: l.role,
    ...(l.roleIndex !== undefined ? { roleIndex: l.roleIndex } : {}),
  };
}

/** Parses a stored scan; `null` (with a warning) for anything malformed: the scan starts over. */
export function parseStoredOversightScan(
  json: string,
): StoredOversightScan | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    console.warn('Dropping an oversight scan record that is not valid JSON.');
    return null;
  }
  const v = value as Partial<StoredOversightScan> | null;
  const valid =
    !!v &&
    typeof v === 'object' &&
    v.version === 1 &&
    (v.cursor === null ||
      (typeof v.cursor === 'string' && /^\d+\/\d+$/.test(v.cursor))) &&
    typeof v.scannedAt === 'number' &&
    Array.isArray(v.legs) &&
    v.legs.every(validLeg);
  if (!valid) {
    console.warn('Dropping a malformed oversight scan record.');
    return null;
  }
  return {
    version: 1,
    cursor: v.cursor!,
    scannedAt: v.scannedAt!,
    legs: v.legs!.map(cleanLeg),
  };
}

const store = accountScopedStore<StoredOversightScan>({
  prefix: OVERSIGHT_SCAN_PREFIX,
  parse: parseStoredOversightScan,
  what: 'oversight scan',
});

/** `polymesh_oversight_scan_<genesis>_<account>`. */
export const oversightStorageKey = store.key;

export function loadOversightScan(
  genesisHash: string,
  accountPublicKey: string,
): StoredOversightScan | null {
  return store.load(genesisHash, accountPublicKey);
}

/** Saves the listed fields only, whatever the input holds. */
export function saveOversightScan(
  genesisHash: string,
  accountPublicKey: string,
  scan: StoredOversightScan,
): void {
  store.save(genesisHash, accountPublicKey, {
    version: 1,
    cursor: scan.cursor,
    scannedAt: scan.scannedAt,
    legs: scan.legs.map(cleanLeg),
  });
}

/** Removes every oversight scan record of an account, on every network (key deletion). */
export function deleteOversightScansOfAccount(accountPublicKey: string): void {
  store.deleteForAccount(accountPublicKey);
}
