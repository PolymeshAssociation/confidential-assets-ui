/**
 * Collecting the proofs of a settlement draft (the coordinator's side)
 *
 * Each party sends back a proofs file. Its entries are placed by the leg reference each proof
 * itself carries (`legRef()`, read in the worker by `readInstantProof`), so they can be added in
 * any order, as `InstantSettlementProofBuilder` takes them. What is refused here is what can be
 * told before the bundle is built: a proof of another settlement, a leg the draft doesn't have, a
 * second sender or receiver proof for a leg, the same mediator twice, more mediator proofs than
 * the leg needs. The rest (a proof built for another submitter, a wrong amount) only the chain
 * can tell: "the chain verifies them all against the signing account ... The builder can't check
 * this, as a proof doesn't record its submitter" (library doc).
 *
 * `draftProgress` is pure. `addProofsToDraft` reads each proof in the worker (no key).
 */

import type { SettlementDraftRecord } from '@/services/storage/draftStorage';
import type { AffirmRole, PartyRole } from '@/types/roles';
import { pluralWord } from '@/utils/formatText';
import { sameAccount } from '@/utils/sameAccount';
import type { DartKeylessApi } from '../dartApi';
import type { DraftProofEntry, SettlementProofsV1 } from './draftFormat';

export interface DraftSlotStatus {
  legId: number;
  sender: boolean;
  receiver: boolean;
  /** Mediator proofs held for the leg. */
  mediators: number;
  /** How many the leg needs; undefined when not known here. */
  mediatorsNeeded?: number;
}

export type AddProofRefusal =
  | 'otherSettlement'
  | 'noSuchLeg'
  | 'slotTaken'
  | 'duplicate'
  | 'tooManyMediators'
  | 'unreadable';

export type AddProofResult =
  | { ok: true; entry: DraftProofEntry }
  | { ok: false; reason: AddProofRefusal; entry: DraftProofEntry };

/** A proofs file that can't be used in this draft at all. Nothing was added. */
export class DraftProofsRefusedError extends Error {
  readonly reason: 'otherSubmitter' | 'otherNetwork' | 'otherSettlement';
  readonly submitter?: string;

  constructor(
    reason: DraftProofsRefusedError['reason'],
    detail: { submitter?: string } = {},
  ) {
    super(
      reason === 'otherSubmitter'
        ? `These proofs were built for another submitter (${detail.submitter}). They cannot be used in this draft.`
        : reason === 'otherNetwork'
          ? 'This file is for another network.'
          : 'These proofs are for another transfer.',
    );
    this.name = 'DraftProofsRefusedError';
    this.reason = reason;
    if (detail.submitter !== undefined) this.submitter = detail.submitter;
  }
}

const COUNT_WORDS = ['no', 'one', 'two', 'three', 'four', 'five'];

/** `"leg ID 0 receiver"`, `"leg ID 1 one mediator"`. */
function missingText(
  legId: number,
  what: PartyRole | { mediators: number },
): string {
  if (typeof what === 'string') return `leg ID ${legId} ${what}`;
  const n = what.mediators;
  const word = COUNT_WORDS[n] ?? String(n);
  return `leg ID ${legId} ${word} ${pluralWord(n, 'mediator')}`;
}

/**
 * Each leg's proofs held, whether the set is complete (`'unknown'` without the mediator counts:
 * a draft opened, not created, here), and what is missing as text.
 */
export function draftProgress(
  record: Pick<SettlementDraftRecord, 'draft' | 'received' | 'mediatorCounts'>,
): {
  slots: DraftSlotStatus[];
  complete: boolean | 'unknown';
  missing: string[];
} {
  const slots: DraftSlotStatus[] = [];
  const missing: string[] = [];
  let complete: boolean | 'unknown' = true;
  for (let legId = 0; legId < record.draft.legCount; legId++) {
    const of = (role: AffirmRole) =>
      record.received.filter((e) => e.legId === legId && e.role === role);
    const needed = record.mediatorCounts?.[legId];
    const slot: DraftSlotStatus = {
      legId,
      sender: of('sender').length > 0,
      receiver: of('receiver').length > 0,
      mediators: of('mediator').length,
      ...(needed !== undefined ? { mediatorsNeeded: needed } : {}),
    };
    slots.push(slot);
    if (!slot.sender) missing.push(missingText(legId, 'sender'));
    if (!slot.receiver) missing.push(missingText(legId, 'receiver'));
    if (needed !== undefined && slot.mediators < needed) {
      missing.push(missingText(legId, { mediators: needed - slot.mediators }));
    }
  }
  if (missing.length > 0) complete = false;
  else if (!record.mediatorCounts) complete = 'unknown';
  return { slots, complete, missing };
}

/** Where `entry` would go, or why it can't. Pure. */
export function placeProof(
  record: Pick<SettlementDraftRecord, 'draft' | 'received' | 'mediatorCounts'>,
  entry: DraftProofEntry,
): AddProofResult {
  if (entry.legId >= record.draft.legCount) {
    return { ok: false, reason: 'noSuchLeg', entry };
  }
  if (record.received.some((e) => e.proof === entry.proof)) {
    return { ok: false, reason: 'duplicate', entry };
  }
  const sameLeg = record.received.filter(
    (e) => e.legId === entry.legId && e.role === entry.role,
  );
  if (entry.role !== 'mediator') {
    if (sameLeg.length > 0) return { ok: false, reason: 'slotTaken', entry };
    return { ok: true, entry };
  }
  if (
    entry.mediatorIndex !== undefined &&
    sameLeg.some((e) => e.mediatorIndex === entry.mediatorIndex)
  ) {
    return { ok: false, reason: 'slotTaken', entry };
  }
  const needed = record.mediatorCounts?.[entry.legId];
  if (needed !== undefined && sameLeg.length >= needed) {
    return { ok: false, reason: 'tooManyMediators', entry };
  }
  return { ok: true, entry };
}

/**
 * Adds a party's proofs file to the draft. Each entry is read in the worker: its leg is the one
 * the proof itself names, not the file's label.
 * @returns the record with the proofs added, and each entry's result in file order
 * @throws DraftProofsRefusedError when the file is for another network, settlement or submitter
 */
export async function addProofsToDraft(params: {
  record: SettlementDraftRecord;
  file: SettlementProofsV1;
  dart: Pick<DartKeylessApi, 'readInstantProof'>;
}): Promise<{ record: SettlementDraftRecord; results: AddProofResult[] }> {
  const { file, dart } = params;
  const { draft } = params.record;
  if (file.genesisHash.toLowerCase() !== draft.genesisHash.toLowerCase()) {
    throw new DraftProofsRefusedError('otherNetwork');
  }
  if (file.settlementRef.toLowerCase() !== draft.settlementRef.toLowerCase()) {
    throw new DraftProofsRefusedError('otherSettlement');
  }
  if (!sameAccount(file.submitter, draft.submitter)) {
    throw new DraftProofsRefusedError('otherSubmitter', {
      submitter: file.submitter,
    });
  }
  let record = params.record;
  const results: AddProofResult[] = [];
  for (const given of file.proofs) {
    let legRef: { settlementRef: string; legId: number };
    try {
      ({ legRef } = await dart.readInstantProof({
        role: given.role,
        proofHex: given.proof,
      }));
    } catch {
      results.push({ ok: false, reason: 'unreadable', entry: given });
      continue;
    }
    const entry: DraftProofEntry = { ...given, legId: legRef.legId };
    if (legRef.settlementRef !== draft.settlementRef.toLowerCase()) {
      results.push({ ok: false, reason: 'otherSettlement', entry });
      continue;
    }
    const placed = placeProof(record, entry);
    results.push(placed);
    if (placed.ok)
      record = { ...record, received: [...record.received, entry] };
  }
  return { record, results };
}

/** The record without `entry` (to replace a party's proof). */
export function removeProofFromDraft(
  record: SettlementDraftRecord,
  entry: Pick<DraftProofEntry, 'proof'>,
): SettlementDraftRecord {
  return {
    ...record,
    received: record.received.filter((e) => e.proof !== entry.proof),
  };
}
