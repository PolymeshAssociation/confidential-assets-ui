/**
 * Update the sender's counter after an executed settlement leg
 *
 * The sender's counter update lowers the counter its affirmation raised.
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
 * Update the sender's counter after an executed settlement leg
 *
 * @returns the transaction result and the settled, persisted account state record
 * @throws StateNotSpendableError before any proof is built if the last outcome is unknown
 * @throws the refusal error (pending state discarded), TransactionOutcomeUnknownError (record
 *   flagged `pendingUnknown`) or CommitmentMismatch
 */
export async function updateSenderCounter(
  params: LegStateProofParams,
): Promise<SettlementOperationResult> {
  return runLegStateProof('senderCounterUpdate', params);
}
