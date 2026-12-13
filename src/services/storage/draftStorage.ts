/**
 * Settlement draft storage (localStorage)
 *
 * One record per draft this browser created or opened, under
 * `polymesh_settlement_draft_<genesisHash>_<settlementRef>`. A record holds public values only:
 * the draft (a settlement proof, a reference, an address), the proofs collected, and the answers
 * built here. No amount, asset ID or party key is stored for a draft: the coordinator's clear legs
 * live only in its form, and a party's key reads its legs again whenever it opens the draft.
 */

import type {
  DraftProofEntry,
  SettlementDraftV1,
} from '@/services/confidential/settlement/draftFormat';
import {
  DRAFT_TYPE,
  parseDraftProofEntry,
  parseSettlementFile,
  serializeSettlementFile,
} from '@/services/confidential/settlement/draftFormat';
import { draftKey, draftsPrefix } from './keys';
import { isQuotaError, listByPrefix } from './localStore';

export interface DraftAnswer {
  accountPublicKey: string;
  proofs: DraftProofEntry[];
  at: number;
}

export interface SettlementDraftRecord {
  version: 1;
  draft: SettlementDraftV1;
  /** A local name for the list. Never written to a shared file. */
  label?: string;
  /** Set where the draft was created: mediator proofs needed per leg. */
  mediatorCounts?: number[];
  /** Proofs collected here, by the coordinator. Public values. */
  received: DraftProofEntry[];
  /** Answers built in this browser, by key, so they can be shown and exported again. */
  answers: DraftAnswer[];
  /** After a submit from this browser. */
  submitted?:
    | { txHash: string; blockNumber: number }
    | { outcomeUnknown: true };
  savedAt: number;
}

/** localStorage is full: the record was not saved. Keep the data in memory and offer the file. */
export class DraftStorageFullError extends Error {
  constructor(cause: unknown) {
    super("This browser's storage is full. Download the file to keep it.", {
      cause,
    });
    this.name = 'DraftStorageFullError';
  }
}

// ============================================================================
// (De)serialisation
// ============================================================================

function entries(value: unknown): DraftProofEntry[] | null {
  if (!Array.isArray(value)) return null;
  try {
    return value.map(parseDraftProofEntry);
  } catch {
    return null;
  }
}

/** JSON of a record, built from its known fields only. */
export function serializeDraftRecord(record: SettlementDraftRecord): string {
  const out: SettlementDraftRecord = {
    version: 1,
    draft: JSON.parse(serializeSettlementFile(record.draft)),
    ...(record.label !== undefined ? { label: record.label } : {}),
    ...(record.mediatorCounts
      ? { mediatorCounts: [...record.mediatorCounts] }
      : {}),
    received: record.received.map((e) => parseDraftProofEntry(e)),
    answers: record.answers.map((a) => ({
      accountPublicKey: a.accountPublicKey,
      proofs: a.proofs.map((e) => parseDraftProofEntry(e)),
      at: a.at,
    })),
    ...(record.submitted
      ? {
          submitted:
            'outcomeUnknown' in record.submitted
              ? { outcomeUnknown: true as const }
              : {
                  txHash: record.submitted.txHash,
                  blockNumber: record.submitted.blockNumber,
                },
        }
      : {}),
    savedAt: record.savedAt,
  };
  return JSON.stringify(out);
}

/**
 * Parses a stored draft record. Returns `null` (and warns) for anything that isn't a well-formed
 * version 1 record, so that one bad entry can't break the list.
 */
export function parseDraftRecord(json: string): SettlementDraftRecord | null {
  const drop = () => {
    console.warn(
      'Dropping a malformed or unsupported settlement draft record.',
    );
    return null;
  };
  let r: Record<string, unknown>;
  try {
    r = JSON.parse(json);
  } catch {
    return drop();
  }
  if (!r || typeof r !== 'object' || r.version !== 1) return drop();
  let draft: SettlementDraftV1;
  try {
    const parsed = parseSettlementFile(JSON.stringify(r.draft));
    if (parsed.type !== DRAFT_TYPE) return drop();
    draft = parsed;
  } catch {
    return drop();
  }
  const received = entries(r.received);
  if (!received) return drop();
  if (!Array.isArray(r.answers)) return drop();
  const answers: DraftAnswer[] = [];
  for (const a of r.answers as Record<string, unknown>[]) {
    const proofs = entries(a?.proofs);
    if (
      !proofs ||
      typeof a.accountPublicKey !== 'string' ||
      typeof a.at !== 'number'
    ) {
      return drop();
    }
    answers.push({ accountPublicKey: a.accountPublicKey, proofs, at: a.at });
  }
  const counts = r.mediatorCounts;
  if (
    counts !== undefined &&
    !(
      Array.isArray(counts) &&
      counts.length === draft.legCount &&
      counts.every((c) => Number.isInteger(c) && c >= 0 && c <= 255)
    )
  ) {
    return drop();
  }
  if (r.label !== undefined && typeof r.label !== 'string') return drop();
  if (typeof r.savedAt !== 'number') return drop();
  const s = r.submitted as Record<string, unknown> | undefined;
  let submitted: SettlementDraftRecord['submitted'];
  if (s !== undefined) {
    if (s && s.outcomeUnknown === true) submitted = { outcomeUnknown: true };
    else if (
      s &&
      typeof s.txHash === 'string' &&
      typeof s.blockNumber === 'number'
    ) {
      submitted = { txHash: s.txHash, blockNumber: s.blockNumber };
    } else return drop();
  }
  return {
    version: 1,
    draft,
    ...(r.label !== undefined ? { label: r.label as string } : {}),
    ...(counts !== undefined ? { mediatorCounts: counts as number[] } : {}),
    received,
    answers,
    ...(submitted ? { submitted } : {}),
    savedAt: r.savedAt,
  };
}

// ============================================================================
// Storage
// ============================================================================

/**
 * Saves the record (its `savedAt` is set now).
 * @throws DraftStorageFullError when localStorage is full; any other write error as is
 */
export function saveDraftRecord(record: SettlementDraftRecord): void {
  const key = draftKey(record.draft.genesisHash, record.draft.settlementRef);
  try {
    localStorage.setItem(
      key,
      serializeDraftRecord({ ...record, savedAt: Date.now() }),
    );
  } catch (err) {
    if (isQuotaError(err)) throw new DraftStorageFullError(err);
    throw err;
  }
}

export function getDraftRecord(
  genesisHash: string,
  settlementRef: string,
): SettlementDraftRecord | null {
  try {
    const stored = localStorage.getItem(draftKey(genesisHash, settlementRef));
    return stored ? parseDraftRecord(stored) : null;
  } catch (err) {
    console.error('Failed to read a settlement draft record:', err);
    return null;
  }
}

/** A new record for a draft opened (not created) here. */
export function openedRecord(draft: SettlementDraftV1): SettlementDraftRecord {
  return { version: 1, draft, received: [], answers: [], savedAt: Date.now() };
}

/**
 * The record to show for a draft being opened: the stored one; else the caller's in-memory record
 * of the same draft (one that could not be saved, e.g. storage full at creation, keeps its
 * mediator counts and proofs); else a new one.
 */
export function recordForOpen(
  draft: SettlementDraftV1,
  inMemory?: SettlementDraftRecord | null,
  stored: SettlementDraftRecord | null = getDraftRecord(
    draft.genesisHash,
    draft.settlementRef,
  ),
): SettlementDraftRecord {
  if (stored) return stored;
  if (
    inMemory &&
    inMemory.draft.settlementRef.toLowerCase() ===
      draft.settlementRef.toLowerCase() &&
    inMemory.draft.genesisHash.toLowerCase() === draft.genesisHash.toLowerCase()
  )
    return inMemory;
  return openedRecord(draft);
}

/** Removes the draft record only: never a state record. */
export function deleteDraftRecord(
  genesisHash: string,
  settlementRef: string,
): void {
  localStorage.removeItem(draftKey(genesisHash, settlementRef));
}

/** This chain's draft records, newest first. */
export function listDraftRecords(genesisHash: string): SettlementDraftRecord[] {
  let out: SettlementDraftRecord[] = [];
  try {
    out = listByPrefix(draftsPrefix(genesisHash), parseDraftRecord).map(
      (r) => r.value,
    );
  } catch (err) {
    console.error('Failed to list settlement draft records:', err);
  }
  return out.sort((a, b) => b.draft.createdAt - a.draft.createdAt);
}
