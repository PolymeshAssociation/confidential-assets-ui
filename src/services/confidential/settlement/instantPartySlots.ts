/**
 * The sender and receiver slots of a transfer whose proofs are all built for one submitter:
 * the instant settlement (`executeInstantSettlement.ts`) and the answer to a settlement draft
 * (`answerSettlementDraft.ts`). Each slot holds the account state it spends.
 *
 * Both flows lock every state first (`withStateLocks`), open the slots synchronously
 * (`openPartySlots`, before any `await`), check them against the finalized chain
 * (`assertSlotsCurrent`), build each slot's proof (`buildInstantPartyProof`) and free the
 * states at the end (`freeSlots`).
 */

import type { AccountAssetStateRecord } from '@/types/asset';
import type { PartyRole } from '@/types/roles';
import type { ApiPromise } from '@polkadot/api';
import type { AccountAssetState, TransitionKind } from '@polymesh/dart-wasm';
import type { DartApi } from '../dartApi';
import {
  buildStateProof,
  openSpendableState,
  requireLeafIndex,
} from '../spendableState';
import { assertStateCurrent } from '../stateHealth';
import { InstantSettlementUnavailableError } from './instantSettlementUnavailable';
import { legCheck, legRef } from './settlementHelpers';

/** A sender or receiver proof owed, with the leg amount. */
export interface PartySlotPlan {
  accountPublicKey: string;
  assetId: string;
  legId: number;
  role: PartyRole;
  amount: bigint;
}

/** A planned slot with the state it spends; the proof's fields once built. */
export interface PartySlot extends PartySlotPlan {
  record: AccountAssetStateRecord;
  state: AccountAssetState;
  /** The state's nullifier before the proof. */
  nullifier: string;
  leafIndex: bigint;
  transition?: { kind: TransitionKind; rootBlock: number };
  /** The proof's nullifier and new commitment, as the extrinsic publishes them. */
  publicValues?: { nullifier: string; updatedCommitment: string };
  proofHex?: string;
}

/**
 * Reads and guards every slot's state, in order, synchronously: the record exists, the state
 * can be spent (`assertSpendable`), it has a leaf index, and a sender's balance covers its
 * amount. Frees every state it opened if it throws.
 *
 * @throws InstantSettlementUnavailableError `stateMissing`, `insufficientBalance`
 * @throws StateStaleError, StateNotSpendableError, or `NO_LEAF_INDEX_MESSAGE`
 */
export function openPartySlots(
  planned: readonly PartySlotPlan[],
  readState: (
    accountPublicKey: string,
    assetId: string,
  ) => AccountAssetStateRecord | null,
): PartySlot[] {
  const slots: PartySlot[] = [];
  try {
    for (const s of planned) {
      const record = readState(s.accountPublicKey, s.assetId);
      if (!record) {
        throw new InstantSettlementUnavailableError('stateMissing', {
          legId: s.legId,
          accountPublicKey: s.accountPublicKey,
        });
      }
      const state = openSpendableState(record);
      const slot: PartySlot = {
        ...s,
        record,
        state,
        nullifier: '',
        leafIndex: 0n,
      };
      slots.push(slot);
      slot.leafIndex = requireLeafIndex(state);
      if (s.role === 'sender' && state.balance() < s.amount) {
        throw new InstantSettlementUnavailableError('insufficientBalance', {
          legId: s.legId,
          accountPublicKey: s.accountPublicKey,
        });
      }
      slot.nullifier = state.nullifier();
    }
  } catch (e) {
    freeSlots(slots);
    throw e;
  }
  return slots;
}

/**
 * `assertStateCurrent` for each slot, in order.
 * @throws StateStaleError (that slot's record saved flagged `stale`), or the chain error
 */
export async function assertSlotsCurrent(
  slots: readonly PartySlot[],
  deps: {
    polkadotApi: ApiPromise;
    persistState: (record: AccountAssetStateRecord) => void;
  },
): Promise<void> {
  for (const slot of slots) {
    await assertStateCurrent({
      polkadotApi: deps.polkadotApi,
      record: slot.record,
      state: slot.state,
      persistState: deps.persistState,
    });
  }
}

/**
 * Builds the slot's instant affirmation proof for `submitter` (`instantSenderAffirmation` or
 * `instantReceiverAffirmation`) and keeps the state after it, its transition, public values
 * and proof in the slot.
 */
export async function buildInstantPartyProof(args: {
  dart: Pick<DartApi, 'accountLeafPath' | 'legStateProof'>;
  polkadotApi: ApiPromise;
  slot: PartySlot;
  ref: string;
  legBytes: Uint8Array;
  submitter: string;
}): Promise<void> {
  const { dart, polkadotApi, slot, ref, legBytes, submitter } = args;
  const { state, built } = await buildStateProof({
    dart,
    polkadotApi,
    state: slot.state,
    leafIndex: slot.leafIndex,
    build: ({ stateBytes, pathBytes }) =>
      dart.legStateProof({
        kind:
          slot.role === 'sender'
            ? 'instantSenderAffirmation'
            : 'instantReceiverAffirmation',
        stateBytes,
        pathBytes,
        legRef: legRef(ref, slot.legId),
        legBytes,
        check: legCheck(slot.assetId, slot.amount),
        submitter,
      }),
  });
  slot.state = state;
  slot.transition = built.transition;
  slot.publicValues = built.publicValues;
  slot.proofHex = built.proofHex;
}

/** Frees every slot's state (one already freed is skipped). */
export function freeSlots(slots: readonly PartySlot[]): void {
  for (const slot of slots) {
    try {
      slot.state.free();
    } catch {
      // Already freed.
    }
  }
}
