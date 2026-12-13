/**
 * Withdraw a proof handed over for an instant settlement
 *
 * A party that built its sender or receiver proof for someone else's bundle
 * (`buildDraftProofs`) keeps its state "handed over": the pending update stays until the chain
 * shows the transfer or the proof expires. Withdrawing frees the balance for other transfers
 * before that. It needs no key and sends nothing.
 *
 * Under the state lock: the pending update is shelved (`shelvePendingUpdate`: the state's bytes
 * with the update, its `pendingCommitment()`, kind and root block) and discarded
 * (`AccountAssetState.discardPendingState()`), which is the write `settleRecord` makes for a
 * refusal seen before finality.
 *
 * A withdrawn proof is **not revoked**: the submitter still holds it, and the browser cannot take
 * it back. What happens next is settled by the state check (`decideHealth`):
 * - the bundle lands anyway: the state's nullifier is spent and the shelved commitment is a leaf,
 *   so rule A2 restores and commits it, and the balance is right;
 * - the party spends the state first with any other transaction: the bundle is then refused
 *   (`NullifierAlreadyUsed`) and can never land. This is how a party really cancels;
 * - neither: the shelf entry is pruned when its proof expires.
 */

import {
  getAccountAssetState,
  saveAccountAssetState,
} from '@/services/storage/assetStorage';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { AccountAssetState } from '@polymesh/dart-wasm';
import {
  restoreAccountAssetState,
  shelvePendingUpdate,
  stateRecord,
} from '../helpers';
import { withRestoredState } from '../spendableState';
import { withStateLock } from '../stateLock';

/** The record holds no proof handed over to another submitter. Nothing changed. */
export class NotHandedOverError extends Error {
  constructor() {
    super('This balance has no proof handed over to withdraw.');
    this.name = 'NotHandedOverError';
  }
}

export interface WithdrawHandedOverProofParams {
  accountPublicKey: string;
  assetId: string;
  /** Defaults to `getAccountAssetState`. */
  readState?: (
    accountPublicKey: string,
    assetId: string,
  ) => AccountAssetStateRecord | null;
  /** Defaults to `saveAccountAssetState`. */
  persistState?: (record: AccountAssetStateRecord) => void;
  /** Defaults to `restoreAccountAssetState`. */
  restoreState?: (stateBytes: string) => AccountAssetState;
}

/**
 * Shelves the handed-over update and returns the state to its committed form. Needs no key.
 * @returns the record now in storage (spendable)
 * @throws NotHandedOverError when the record is missing or not handed over
 * @throws StateInUseError when an action holds the state
 */
export function withdrawHandedOverProof(
  params: WithdrawHandedOverProofParams,
): Promise<AccountAssetStateRecord> {
  const {
    accountPublicKey,
    assetId,
    readState = getAccountAssetState,
    persistState = saveAccountAssetState,
    restoreState = restoreAccountAssetState,
  } = params;
  return withStateLock(accountPublicKey, assetId, async () => {
    const record = readState(accountPublicKey, assetId);
    const pendingTx = record?.pendingTx;
    if (!record || !pendingTx?.handedOver) throw new NotHandedOverError();
    return withRestoredState(
      record.stateBytes,
      (state) => {
        if (!state.hasPendingState()) throw new NotHandedOverError();
        const shelved = shelvePendingUpdate(record, state, pendingTx);
        state.discardPendingState();
        const next = stateRecord(record, state, { shelved });
        persistState(next);
        return next;
      },
      restoreState,
    );
  });
}
