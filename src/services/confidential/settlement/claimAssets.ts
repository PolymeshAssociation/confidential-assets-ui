/**
 * Claim the amount of an executed settlement leg as its receiver
 *
 * The receiver's claim credits the leg amount and lowers its counter.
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
 * Claim the amount of an executed settlement leg as its receiver
 *
 * @returns the transaction result and the settled, persisted account state record
 * @throws StateNotSpendableError before any proof is built if the last outcome is unknown
 * @throws the refusal error (pending state discarded), TransactionOutcomeUnknownError (record
 *   flagged `pendingUnknown`) or CommitmentMismatch
 */
export async function claimAssets(
  params: LegStateProofParams,
): Promise<SettlementOperationResult> {
  return runLegStateProof('receiverClaim', params);
}
