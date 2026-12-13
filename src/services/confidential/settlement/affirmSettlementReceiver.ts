/**
 * Affirm a settlement leg as its receiver
 *
 * The receiver's affirmation raises its counter; the amount is credited by the claim after execution.
 * Shared flow (`runLegStateProof`): restore the state, refuse one whose last outcome is
 * unknown (`assertSpendable`), build the proof from the on-chain encrypted leg, then submit
 * with `submitWithPendingState`, which persists the pending state before sending and settles
 * it with the outcome.
 */

import type {
  LegStateProofParams,
  SettlementOperationResult,
} from './settlementHelpers';
import { runLegStateProof } from './settlementHelpers';

/**
 * Affirm a settlement leg as its receiver
 *
 * @returns the transaction result and the settled, persisted account state record
 * @throws StateNotSpendableError before any proof is built if the last outcome is unknown
 * @throws the refusal error (pending state discarded), TransactionOutcomeUnknownError (record
 *   flagged `pendingUnknown`) or CommitmentMismatch
 */
export async function affirmSettlementReceiver(
  params: LegStateProofParams,
): Promise<SettlementOperationResult> {
  return runLegStateProof('receiverAffirmation', params);
}
