/**
 * Is a party's stored answer to a draft still live? An answer's sender and receiver proofs each
 * spend one saved state. They are live only while that state is still handed over for this
 * transfer with the same pending update, and the chain has not moved it on. Otherwise the answer
 * is not offered again as good, and the party may build a new one (`ANSWER_WITHDRAWN` in
 * `draftCopy.ts`).
 *
 * A mediator's proof binds no state of the mediator, so a mediator-only answer stays live.
 */

import { listAccountAssetStates } from '@/services/storage/assetStorage';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { DartKeylessApi } from '../dartApi';
import { readStoredState } from '../helpers';
import type { DraftProofEntry } from './draftFormat';

export type AnswerLiveness =
  | { live: true }
  /**
   * `withdrawn`: a state of this key has the proof's update on its shelf (Withdraw proof).
   * `outOfDate`: no state of this key holds the proof's update any more (the balance was
   * updated, the proof expired, or the chain showed the state spent by something else).
   */
  | { live: false; reason: 'withdrawn' | 'outOfDate' };

/** What liveness needs of one saved state. Public values only. */
export interface AnswerStateView {
  /** `pendingTx.handedOver.settlementRef`, when the record is handed over. */
  handedOverRef?: string;
  /** `pendingCommitment()`, when the state holds a pending update. */
  pendingCommitment?: string;
  stale: boolean;
  /** The commitments of the record's shelved updates. */
  shelvedCommitments: string[];
}

const lower = (s: string | undefined) => s?.toLowerCase();

/**
 * Pure: live when every proof's updated commitment is the pending commitment of a state still
 * handed over for `settlementRef` and not stale.
 */
export function answerLiveness(params: {
  settlementRef: string;
  /** The `updatedCommitment` of each sender and receiver proof of the answer. */
  proofCommitments: string[];
  states: AnswerStateView[];
}): AnswerLiveness {
  const ref = params.settlementRef.toLowerCase();
  let withdrawn = false;
  let outOfDate = false;
  for (const raw of params.proofCommitments) {
    const c = raw.toLowerCase();
    const held = params.states.some(
      (s) =>
        lower(s.handedOverRef) === ref &&
        lower(s.pendingCommitment) === c &&
        !s.stale,
    );
    if (held) continue;
    if (
      params.states.some((s) =>
        s.shelvedCommitments.some((x) => lower(x) === c),
      )
    )
      withdrawn = true;
    else outOfDate = true;
  }
  if (withdrawn) return { live: false, reason: 'withdrawn' };
  if (outOfDate) return { live: false, reason: 'outOfDate' };
  return { live: true };
}

/** A stored record as `answerLiveness` reads it. */
export function answerStateView(
  record: AccountAssetStateRecord,
): AnswerStateView {
  const info = readStoredState(record);
  const ref = record.pendingTx?.handedOver?.settlementRef;
  return {
    ...(ref ? { handedOverRef: ref } : {}),
    ...(info.pendingCommitment
      ? { pendingCommitment: info.pendingCommitment }
      : {}),
    stale: !!record.stale,
    shelvedCommitments: (record.shelved ?? []).map((s) => s.commitment),
  };
}

/**
 * Checks a stored answer against this browser's states, after asking the chain about the states
 * still handed over for the transfer (`resolve`: the unknown-outcome resolver, which commits a
 * landed update, discards an expired one and marks a state spent by something else stale).
 * A proof that can't be read counts as out of date.
 */
export async function checkDraftAnswer(params: {
  settlementRef: string;
  accountPublicKey: string;
  proofs: DraftProofEntry[];
  dart: Pick<DartKeylessApi, 'readInstantProof'>;
  /** Resolves these assets' states of the account against the chain. */
  resolve: (assetIds: string[]) => Promise<unknown>;
  listStates?: (accountPublicKey: string) => AccountAssetStateRecord[];
  viewOf?: (record: AccountAssetStateRecord) => AnswerStateView;
}): Promise<AnswerLiveness> {
  const {
    settlementRef,
    accountPublicKey,
    dart,
    resolve,
    listStates = listAccountAssetStates,
    viewOf = answerStateView,
  } = params;
  const stateProofs = params.proofs.filter((p) => p.role !== 'mediator');
  if (stateProofs.length === 0) return { live: true };

  const commitments: string[] = [];
  for (const p of stateProofs) {
    try {
      const read = await dart.readInstantProof({
        role: p.role,
        proofHex: p.proof,
      });
      if (!read.updatedCommitment) return { live: false, reason: 'outOfDate' };
      commitments.push(read.updatedCommitment);
    } catch {
      return { live: false, reason: 'outOfDate' };
    }
  }

  const ref = settlementRef.toLowerCase();
  const handedOver = listStates(accountPublicKey)
    .filter((r) => r.pendingTx?.handedOver?.settlementRef.toLowerCase() === ref)
    .map((r) => r.assetId);
  if (handedOver.length > 0) await resolve(handedOver);

  return answerLiveness({
    settlementRef,
    proofCommitments: commitments,
    states: listStates(accountPublicKey).map(viewOf),
  });
}
