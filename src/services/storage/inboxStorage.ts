/**
 * What the last "find my transfers" scan found for an account: the scan cursor and the legs
 * the key matched. No amounts and no leg bytes: the legs are re-read from the chain when
 * opened. Removed with the key.
 */

import { blockOfEventId } from '@/services/indexer/queries';
import type { AffirmRole } from '@/types/roles';
import { isHex32 } from '@/utils/hex';
import { TRANSFER_SCAN_PREFIX } from './keys';
import { accountScopedStore } from './localStore';

export interface StoredScanLeg {
  settlementId: string;
  legId: number;
  roles: AffirmRole[];
  mediatorIndex?: number;
}

export interface StoredScan {
  version: 1;
  /** A leg's `createdEventId`: the next scan starts after it. */
  cursor: string | null;
  scannedAt: number;
  legs: StoredScanLeg[];
}

const ROLES: ReadonlySet<string> = new Set(['sender', 'receiver', 'mediator']);

function validLeg(l: unknown): l is StoredScanLeg {
  const leg = l as Partial<StoredScanLeg> | null;
  return (
    !!leg &&
    typeof leg === 'object' &&
    typeof leg.settlementId === 'string' &&
    isHex32(leg.settlementId) &&
    typeof leg.legId === 'number' &&
    Number.isSafeInteger(leg.legId) &&
    leg.legId >= 0 &&
    Array.isArray(leg.roles) &&
    leg.roles.length > 0 &&
    leg.roles.every((r) => typeof r === 'string' && ROLES.has(r)) &&
    (leg.mediatorIndex === undefined ||
      (typeof leg.mediatorIndex === 'number' &&
        Number.isSafeInteger(leg.mediatorIndex)))
  );
}

/** Parses a stored scan; `null` (with a warning) for anything malformed: the scan starts over. */
export function parseStoredScan(json: string): StoredScan | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    console.warn('Dropping a transfer scan record that is not valid JSON.');
    return null;
  }
  const v = value as Partial<StoredScan> | null;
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
    console.warn('Dropping a malformed transfer scan record.');
    return null;
  }
  return {
    version: 1,
    cursor: v.cursor!,
    scannedAt: v.scannedAt!,
    legs: v.legs!.map((l) => ({
      settlementId: l.settlementId,
      legId: l.legId,
      roles: [...l.roles],
      ...(l.mediatorIndex !== undefined
        ? { mediatorIndex: l.mediatorIndex }
        : {}),
    })),
  };
}

const store = accountScopedStore<StoredScan>({
  prefix: TRANSFER_SCAN_PREFIX,
  parse: parseStoredScan,
  what: 'transfer scan',
});

export function loadScan(
  genesisHash: string,
  accountPublicKey: string,
): StoredScan | null {
  return store.load(genesisHash, accountPublicKey);
}

export function saveScan(
  genesisHash: string,
  accountPublicKey: string,
  scan: StoredScan,
): void {
  store.save(genesisHash, accountPublicKey, scan);
}

/** Removes every scan record of an account, on every network (key deletion). */
export function deleteScansOfAccount(accountPublicKey: string): void {
  store.deleteForAccount(accountPublicKey);
}

/**
 * Where the next scan starts: the stored cursor, or `undefined` (start over, and drop the
 * stored legs) when the cursor's block is above what the indexer has processed. A `--tmp` dev
 * chain restarts with the same genesis hash; this is how a reset chain is noticed. Used by the
 * transfer scan and the oversight scan.
 */
export function scanResumePoint({
  stored,
  lastProcessedHeight,
}: {
  stored: { cursor: string | null } | null;
  lastProcessedHeight: number;
}): string | undefined {
  if (!stored?.cursor) return undefined;
  try {
    return blockOfEventId(stored.cursor) <= lastProcessedHeight
      ? stored.cursor
      : undefined;
  } catch {
    return undefined;
  }
}
