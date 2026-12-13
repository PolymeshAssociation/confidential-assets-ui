/**
 * Answer a settlement draft: a party's part of an instant settlement built across browsers
 *
 * `openSettlementDraft` (keyless) reads the draft's settlement proof (`SettlementProof.fromHex`
 * in the worker: reference, leg count, root block, memo and each leg's encrypted bytes) and
 * checks it against the draft's own fields and the chain. `readDraftRoles` (keyed) finds the
 * legs this key sends, receives or mediates (`identifyRole` and `mediatorIndex`, then
 * `tryDecrypt` or `tryDecryptAsMediatorOrAuditor` on those legs only). `buildDraftProofs`
 * builds this key's proofs, each for the draft's submitter:
 * `instantSenderAffirmationProof(…, submitter)`, `instantReceiverAffirmationProof(…, submitter)`
 * and an accepting `mediatorAffirmationProof(…, true, …, submitter)`. They go into the
 * coordinator's `executeInstantSettlement` bundle; nothing is submitted here.
 *
 * A sender's or receiver's proof spends its account state, but someone else submits it, later
 * or never. So before any proof leaves this call, every state it spends is saved "handed over":
 * flagged `pendingUnknown` with `pendingTx.handedOver`, and no era (`mortalUntilBlock`). The
 * state check then commits it when the chain shows it (rule A1), waits while the proof can still
 * land (A10), and discards it once the proof's account root expired (A7). The user can withdraw
 * it earlier (`withdrawHandedOverProof`).
 *
 * Order: state proofs, then the save, then mediator proofs (they touch no state). A throw before
 * the save leaves nothing written; a failed save puts the original records back and returns no
 * proof; a throw while building a mediator proof does the same, as no proof has left this call.
 */

import {
  getAccountAssetState,
  saveAccountAssetState,
} from '@/services/storage/assetStorage';
import type { AccountAssetStateRecord, PendingTxInfo } from '@/types/asset';
import type { AffirmRole, PartyRole } from '@/types/roles';
import type { SettlementLegDetails } from '@/types/settlement';
import type { ApiPromise } from '@polkadot/api';
import { readSettlementStatus } from '../chainReads';
import type { DartApi, DartKeylessApi } from '../dartApi';
import { readFinalizedBlock } from '../finalizedBlock';
import { persistAllOrPutBack, stateRecord } from '../helpers';
import { withStateLocks } from '../stateLock';
import type { LegDecryptBounds } from './decryptSettlement';
import { decryptEncryptedLegLazily } from './decryptSettlement';
import { rootExpiresAt } from './draftChain';
import type {
  DraftProofEntry,
  SettlementDraftV1,
  SettlementProofsV1,
} from './draftFormat';
import { PROOFS_TYPE } from './draftFormat';
import type { PartySlot } from './instantPartySlots';
import {
  assertSlotsCurrent,
  buildInstantPartyProof,
  freeSlots,
  openPartySlots,
} from './instantPartySlots';
import { legCheck, legRef } from './settlementHelpers';

// ============================================================================
// Errors
// ============================================================================

export type SettlementDraftErrorReason =
  | 'wrongChain'
  | 'proofMismatch'
  | 'unreadable'
  | 'alreadyOnChain'
  | 'expired'
  | 'stateUsedTwice'
  | 'noRole';

const DRAFT_ERROR_MESSAGES: Record<SettlementDraftErrorReason, string> = {
  wrongChain: 'This file is for another network.',
  proofMismatch:
    'This draft’s details do not match its settlement proof. Ask for the draft again.',
  unreadable: 'This draft’s settlement proof cannot be read.',
  alreadyOnChain: 'This transfer is already on chain.',
  expired:
    'This draft’s proof is too old to submit (older than 24 hours). Ask for a new draft.',
  stateUsedTwice:
    'This transfer cannot settle in one transaction: your key appears twice for the same asset. Ask for an ordinary transfer and affirm each leg.',
  noRole:
    'This key is not a sender, receiver or mediator of any leg in this draft.',
};

/** A draft that can't be opened or answered. Nothing was written. */
export class SettlementDraftError extends Error {
  readonly reason: SettlementDraftErrorReason;

  constructor(reason: SettlementDraftErrorReason, cause?: unknown) {
    super(DRAFT_ERROR_MESSAGES[reason], cause ? { cause } : undefined);
    this.name = 'SettlementDraftError';
    this.reason = reason;
  }
}

// ============================================================================
// Open (keyless)
// ============================================================================

export interface OpenedDraft {
  draft: SettlementDraftV1;
  /** From `readSettlementProof`, checked against the draft's own fields. */
  legs: Uint8Array[];
  memoText?: string;
  /** `absent`, or the chain's status when the reference is already on chain. */
  onChain: 'absent' | string;
  /** Chain time (ms, decimal) after which the settlement proof's root is too old; null if gone. */
  expiresAtMs: string | null;
}

/**
 * Reads a draft's settlement proof and checks it against the draft and the chain, at the
 * finalized head.
 * @throws SettlementDraftError `wrongChain`, `proofMismatch`, `unreadable`
 */
export async function openSettlementDraft(params: {
  draft: SettlementDraftV1;
  genesisHash: string;
  polkadotApi: ApiPromise;
  dart: Pick<DartKeylessApi, 'readSettlementProof'>;
}): Promise<OpenedDraft> {
  const { draft, genesisHash, polkadotApi, dart } = params;
  if (draft.genesisHash.toLowerCase() !== genesisHash.toLowerCase()) {
    throw new SettlementDraftError('wrongChain');
  }
  let read: Awaited<ReturnType<DartKeylessApi['readSettlementProof']>>;
  try {
    read = await dart.readSettlementProof({ proofHex: draft.settlementProof });
  } catch (err) {
    throw new SettlementDraftError('unreadable', err);
  }
  if (
    read.settlementRef !== draft.settlementRef.toLowerCase() ||
    read.legCount !== draft.legCount ||
    read.rootBlock !== draft.rootBlock ||
    read.legs.length !== draft.legCount
  ) {
    throw new SettlementDraftError('proofMismatch');
  }
  const finalized = await readFinalizedBlock(polkadotApi);
  const [onChain, expires] = await Promise.all([
    readSettlementStatus({
      polkadotApi,
      settlementRef: read.settlementRef,
      at: finalized.hash,
    }),
    // Read at the best head: a root above the finalized head is not gone.
    rootExpiresAt({ polkadotApi, tree: 'asset', rootBlock: read.rootBlock }),
  ]);
  return {
    draft,
    legs: read.legs,
    ...(read.memoText !== undefined ? { memoText: read.memoText } : {}),
    onChain,
    expiresAtMs: expires?.toString() ?? null,
  };
}

// ============================================================================
// Roles (keyed)
// ============================================================================

export interface DraftLegRole {
  legId: number;
  role: AffirmRole;
  mediatorIndex?: number;
  /** The leg as this key decrypts it. */
  leg: SettlementLegDetails;
}

/**
 * Which legs this key is a sender, receiver or mediator of, each decrypted. Auditor-only legs are
 * not listed. `scanLegs` first (no amount search), then only the legs with a role are decrypted.
 */
export async function readDraftRoles(params: {
  opened: Pick<OpenedDraft, 'legs'>;
  dart: Pick<
    DartApi,
    'scanLegs' | 'decryptLegAsParty' | 'decryptLegAsKeyHolder'
  >;
  resolveBounds: () => Promise<LegDecryptBounds>;
}): Promise<DraftLegRole[]> {
  const { opened, dart, resolveBounds } = params;
  const { results } = await dart.scanLegs({ legs: opened.legs });
  const roles: DraftLegRole[] = [];
  for (const [legId, scan] of results.entries()) {
    if (!scan.ok) continue;
    if (scan.role === undefined && scan.mediatorIndex === undefined) continue;
    const { leg } = await decryptEncryptedLegLazily(
      legId,
      opened.legs[legId],
      dart,
      { resolveBounds },
    );
    for (const role of ['sender', 'receiver'] as const) {
      if (leg.roles.includes(role)) roles.push({ legId, role, leg });
    }
    const mediatorIndex = leg.mediatorIndex ?? scan.mediatorIndex;
    if (leg.roles.includes('mediator') || scan.mediatorIndex !== undefined) {
      roles.push({
        legId,
        role: 'mediator',
        ...(mediatorIndex !== undefined ? { mediatorIndex } : {}),
        leg,
      });
    }
  }
  return roles;
}

// ============================================================================
// Build (keyed)
// ============================================================================

export interface BuildDraftProofsParams {
  opened: OpenedDraft;
  roles: DraftLegRole[];
  accountPublicKey: string;
  polkadotApi: ApiPromise;
  dart: DartApi;
  readState?: (
    account: string,
    assetId: string,
  ) => AccountAssetStateRecord | null;
  persistState?: (record: AccountAssetStateRecord) => void;
  onProgress?: (step: { legId: number; role: AffirmRole }) => void;
}

export interface HandedOverState {
  assetId: string;
  legId: number;
  role: PartyRole;
  nullifier: string;
  updatedCommitment: string;
}

export interface BuiltDraftProofs {
  response: SettlementProofsV1;
  /** The sender and receiver states now handed over (records already saved). */
  handedOver: HandedOverState[];
}

/**
 * Builds this key's proofs for the draft's submitter, saving every state it spends as handed
 * over before returning them.
 * @throws SettlementDraftError `alreadyOnChain`, `expired`, `stateUsedTwice`, `noRole`
 * @throws InstantSettlementUnavailableError `stateMissing`, `insufficientBalance`
 * @throws StateInUseError, StateNotSpendableError, StateStaleError before any proof
 * @throws DartWasmError while building: nothing is saved
 */
export async function buildDraftProofs(
  params: BuildDraftProofsParams,
): Promise<BuiltDraftProofs> {
  const {
    opened,
    roles,
    accountPublicKey,
    polkadotApi,
    dart,
    readState = getAccountAssetState,
    persistState = saveAccountAssetState,
    onProgress,
  } = params;
  const { draft } = opened;
  const ref = draft.settlementRef;
  const submitter = draft.submitter;

  // 1. Still open.
  if (opened.onChain !== 'absent') {
    throw new SettlementDraftError('alreadyOnChain');
  }
  if (roles.length === 0) throw new SettlementDraftError('noRole');
  if (opened.expiresAtMs !== null) {
    const finalized = await readFinalizedBlock(polkadotApi);
    if (finalized.now > BigInt(opened.expiresAtMs)) {
      throw new SettlementDraftError('expired');
    }
  }

  // 2. E4 for this key: one proof per account state.
  const partyRoles = roles.filter(
    (r): r is DraftLegRole & { role: PartyRole } => r.role !== 'mediator',
  );
  const assets = new Set<string>();
  for (const r of partyRoles) {
    if (assets.has(r.leg.assetId)) {
      throw new SettlementDraftError('stateUsedTwice');
    }
    assets.add(r.leg.assetId);
  }
  const mediatorRoles = roles.filter((r) => r.role === 'mediator');

  // 3. Every state locked at once, before the first await.
  const locks = partyRoles.map((r) => ({
    accountPublicKey,
    assetId: r.leg.assetId,
  }));
  return withStateLocks(locks, async () => {
    const slots: PartySlot[] = [];
    try {
      // 4. Read and guard.
      slots.push(
        ...openPartySlots(
          partyRoles.map((r) => ({
            accountPublicKey,
            assetId: r.leg.assetId,
            legId: r.legId,
            role: r.role,
            amount: BigInt(r.leg.amount),
          })),
          readState,
        ),
      );
      await assertSlotsCurrent(slots, { polkadotApi, persistState });

      // 5. The state proofs, each for the submitter.
      for (const slot of slots) {
        onProgress?.({ legId: slot.legId, role: slot.role });
        await buildInstantPartyProof({
          dart,
          polkadotApi,
          slot,
          ref,
          legBytes: opened.legs[slot.legId],
          submitter,
        });
      }

      // 6. Save before anything leaves: one synchronous loop.
      const putBack = persistAllOrPutBack(
        slots.map((slot) => {
          const pendingTx: PendingTxInfo = {
            kind: slot.transition!.kind,
            rootBlock: slot.transition!.rootBlock,
            handedOver: { settlementRef: ref, submitter },
          };
          return {
            next: stateRecord(slot.record, slot.state, {
              pendingUnknown: true,
              pendingTx,
              shelved: slot.record.shelved,
            }),
            original: slot.record,
          };
        }),
        persistState,
      );

      // 7. Mediator proofs: no state. No proof has left yet, so a failure puts the states back.
      const mediatorEntries: DraftProofEntry[] = [];
      try {
        for (const r of mediatorRoles) {
          onProgress?.({ legId: r.legId, role: 'mediator' });
          const { proofHex } = await dart.mediatorAffirmationProof({
            legRef: legRef(ref, r.legId),
            legBytes: opened.legs[r.legId],
            accept: true,
            check: legCheck(r.leg.assetId, BigInt(r.leg.amount)),
            submitter,
          });
          mediatorEntries.push({
            role: 'mediator',
            legId: r.legId,
            ...(r.mediatorIndex !== undefined
              ? { mediatorIndex: r.mediatorIndex }
              : {}),
            proof: proofHex,
          });
        }
      } catch (err) {
        putBack();
        throw err;
      }

      // 8. The answer.
      return {
        response: {
          type: PROOFS_TYPE,
          version: 1,
          genesisHash: draft.genesisHash,
          settlementRef: ref,
          submitter,
          proofs: [
            ...slots.map((slot) => ({
              role: slot.role,
              legId: slot.legId,
              proof: slot.proofHex!,
            })),
            ...mediatorEntries,
          ],
        },
        handedOver: slots.map((slot) => ({
          assetId: slot.assetId,
          legId: slot.legId,
          role: slot.role,
          nullifier: slot.publicValues!.nullifier,
          updatedCommitment: slot.publicValues!.updatedCommitment,
        })),
      };
    } finally {
      freeSlots(slots);
    }
  });
}
