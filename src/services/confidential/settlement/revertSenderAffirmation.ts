/**
 * Take back the sender's affirmation of a settlement leg
 *
 * Library call: `AccountAssetState.senderRevertAffirmationProof(keys, path, legRef, leg,
 * check)`. Extrinsic: `confidentialAssets.senderRevertAffirmation(proof)`.
 *
 * The leg amount returns to the sender's balance and its counter falls by one. The chain
 * accepts it only if this account has affirmed the leg as sender, and only while the
 * settlement is pending or after it was rejected. On a pending settlement it rejects the whole
 * settlement, every leg, and this leg's sender status becomes final: it is not a harmless
 * undo. On a rejected settlement it unlocks the amount.
 *
 * Before any proof is built, `assertRevertable` checks both conditions at the best head
 * (`beforeProof`, under the state lock). The chain can still refuse it:
 * `InvalidAffirmationStatusTransition` (not affirmed), `SettlementAlreadyExecuted` (executed,
 * or rejected and finalized), `AlreadyFinalized` (already reverted) or `NullifierAlreadyUsed`.
 * A refusal still costs the fee; the pending state is discarded (`LegProofRefusedError`).
 *
 * Shared flow (`runLegStateProof`): the state lock, `assertSpendable`, `assertStateCurrent`,
 * and the pending state persisted before sending and settled with the outcome.
 */

import { assertRevertable } from './legPrechecks';
import type {
  LegStateProofParams,
  SettlementOperationResult,
} from './settlementHelpers';
import { runLegStateProof } from './settlementHelpers';

/**
 * Take back the sender's affirmation of a pending (which rejects it) or rejected settlement.
 *
 * @returns the transaction result, the settled, persisted record and the chain view
 * @throws RevertUnavailableError before any proof is built (nothing sent)
 * @throws LegProofRefusedError when the chain refused it (fee paid, pending state discarded)
 * @throws the other errors of `runLegStateProof`
 */
export async function revertSenderAffirmation(
  params: LegStateProofParams,
): Promise<SettlementOperationResult> {
  return runLegStateProof('senderRevertAffirmation', params, {
    beforeProof: () =>
      assertRevertable(
        params.polkadotApi,
        params.settlementId,
        params.legId,
        'Sender',
      ),
  });
}
