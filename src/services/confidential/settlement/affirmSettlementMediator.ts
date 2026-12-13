/**
 * Affirm Settlement as Mediator Service
 *
 * A mediator accepts or rejects a settlement leg with `AccountKeys.mediatorAffirmationProof`,
 * built in the worker (`dartHandler.ts`), which finds the mediator in the leg by the account's
 * affirmation key. It spends no account
 * state, so the outcome only decides what to report (`submitWithoutState`).
 */

import type { TxOutcome } from '@/services/transaction/outcome';
import type {
  SubmitTransaction,
  TransactionResult,
} from '@/services/transaction/types';
import { hexByteLength } from '@/utils/hex';
import type { ApiPromise } from '@polkadot/api';
import type { ChainRecord } from '../chainRecord';
import { envelopeOf, mediatorKeyIndexOf, recordOf } from '../chainRecord';
import type { DartApi } from '../dartApi';
import type { LegAmount } from './settlementHelpers';
import {
  legCheck,
  legRef,
  queryEncryptedLegBytes,
  submitWithoutState,
} from './settlementHelpers';

// ============================================================================
// Types
// ============================================================================

export interface AffirmSettlementMediatorParams {
  /** Settlement reference (32 bytes as hex). */
  settlementId: string;
  /** Leg index in the settlement. */
  legId: number;
  /** Asset ID of the leg (decimal string). */
  assetId: string;
  /** Optional amount to check the leg against. `0` is a valid amount. */
  amount?: LegAmount | null;
  /** Accept (affirm) or reject the leg. Defaults to `true`. */
  accept?: boolean;
  polkadotApi: ApiPromise;
  /** The holder of the account's keys (the DART worker in the browser). */
  dart: DartApi;
  submitTransaction: SubmitTransaction;
  onBuildingProof?: () => void;
  onSubmitting?: () => void;
}

export interface AffirmSettlementMediatorResult extends TransactionResult {
  /** The mapped outcome (`unknown` only because no account state was updated). */
  outcome: TxOutcome;
  /** The public record: the leg, accept or reject, the mediator's index. No account state. */
  chainRecord: ChainRecord;
}

// ============================================================================
// Main Function
// ============================================================================

/**
 * Accept or reject a settlement leg as one of its mediators.
 *
 * @throws DartWasmError `NotMediator` if the account doesn't mediate the leg, `AssetMismatch`
 *   or `AmountMismatch` if the check fails
 * @throws the refusal error, or TransactionOutcomeUnknownError when the outcome is unknown
 */
export async function affirmSettlementMediator(
  params: AffirmSettlementMediatorParams,
): Promise<AffirmSettlementMediatorResult> {
  const {
    settlementId,
    legId,
    assetId,
    amount,
    accept = true,
    polkadotApi,
    dart,
    submitTransaction,
    onBuildingProof,
    onSubmitting,
  } = params;
  const check = legCheck(assetId, amount);

  onBuildingProof?.();
  const legBytes = await queryEncryptedLegBytes(
    polkadotApi,
    settlementId,
    legId,
  );
  const { proofHex } = await dart.mediatorAffirmationProof({
    legRef: legRef(settlementId, legId),
    legBytes,
    accept,
    check,
  });

  onSubmitting?.();
  const tx = polkadotApi.tx.confidentialAssets.mediatorAffirmation(proofHex);
  const { result, outcome } = await submitWithoutState(
    () =>
      submitTransaction({ tx, tag: 'confidentialAssets.mediatorAffirmation' }),
    polkadotApi,
  );
  const chainRecord = recordOf(
    envelopeOf('mediatorAffirmation', result, polkadotApi),
    { bytes: hexByteLength(proofHex), count: 1 },
    [],
    {
      call: 'mediatorAffirmation',
      settlementId,
      legId,
      accept,
      keyIndex: mediatorKeyIndexOf(result.events, polkadotApi),
    },
  );
  return { ...result, outcome, chainRecord };
}
