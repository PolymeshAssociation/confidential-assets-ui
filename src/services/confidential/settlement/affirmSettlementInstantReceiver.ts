/**
 * Affirm a settlement leg as its receiver, and settle it now
 *
 * Library call: `AccountAssetState.instantReceiverAffirmationProof(keys, path, legRef, leg,
 * check)`. Extrinsic: `confidentialAssets.instantReceiverAffirmation(proof)`.
 *
 * The chain accepts it only as the settlement's last pending affirmation: every other party of
 * every leg, mediators included, must already have affirmed. It then executes the settlement in
 * the same transaction. The receiver's balance rises by the leg amount at once and its counter
 * does not change, so no claim follows. The parties that affirmed the ordinary way still finish
 * their own legs (claim, counter update).
 *
 * No submitter is passed: a proof submitted on its own takes none, and the chain refuses one
 * built with a submitter (dart-wasm README "Instant settlement"). A submitter is for
 * `executeInstantSettlement` bundles only. So the proof is not bound to the account that signs.
 *
 * Before any proof is built, `assertInstantAffirmable` checks at the best head that this is the
 * last pending affirmation and that it is the receiver's (`beforeProof`, under the state lock).
 * The chain can still refuse it if the settlement changed before inclusion:
 * `NotLastPendingAffirmation` (another party rejected it, or it already executed),
 * `InvalidAffirmationStatusTransition` (this account already affirmed) or
 * `NullifierAlreadyUsed` (the state was spent elsewhere). A refusal still costs the fee; the
 * pending state is discarded (`LegProofRefusedError`).
 *
 * Shared flow (`runLegStateProof`): the state lock, `assertSpendable`, `assertStateCurrent`,
 * and the pending state persisted before sending and settled with the outcome.
 */

import { assertInstantAffirmable } from './legPrechecks';
import type {
  LegStateProofParams,
  SettlementOperationResult,
} from './settlementHelpers';
import { runLegStateProof } from './settlementHelpers';

/**
 * Affirm a settlement leg as its receiver, as the last pending affirmation, executing the
 * settlement in the same transaction.
 *
 * @returns the transaction result, the settled, persisted record and the chain view
 * @throws InstantAffirmationUnavailableError before any proof is built (nothing sent)
 * @throws LegProofRefusedError when the chain refused it (fee paid, pending state discarded)
 * @throws the other errors of `runLegStateProof`
 */
export async function affirmSettlementInstantReceiver(
  params: LegStateProofParams,
): Promise<SettlementOperationResult> {
  return runLegStateProof('instantReceiverAffirmation', params, {
    beforeProof: () =>
      assertInstantAffirmable(
        params.polkadotApi,
        params.settlementId,
        params.legId,
        'Receiver',
      ),
  });
}
