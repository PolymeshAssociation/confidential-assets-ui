/**
 * Create Settlement Instruction Service
 *
 * Builds a settlement proof with `SettlementBuilder` (`buildSettlementProof`, in the worker: it
 * needs no keys, but takes seconds), and submits `confidentialAssets.createSettlement`.
 * Creating a settlement spends no account state.
 */

import type { TxOutcome } from '@/services/transaction/outcome';
import { TransactionOutcomeUnknownError } from '@/services/transaction/outcome';
import type {
  SubmitTransaction,
  TransactionResult,
} from '@/services/transaction/types';
import { hexByteLength } from '@/utils/hex';
import type { ApiPromise } from '@polkadot/api';
import type { EventRecord } from '@polkadot/types/interfaces';
import type { AccountPublicKeys, AssetState } from '@polymesh/dart-wasm';
import type { ChainRecord } from '../chainRecord';
import { envelopeOf, recordOf, settlementDetailsOf } from '../chainRecord';
import type { DartKeylessApi } from '../dartApi';
import { buildSettlementProof } from './buildSettlementProof';
import type { LegAmount } from './settlementHelpers';
import { submitWithoutState } from './settlementHelpers';

// ============================================================================
// Types
// ============================================================================

export interface ISettlementLeg {
  /** Amount in the asset's smallest unit. `0` is allowed. */
  amount: LegAmount;
  senderPublicKeys: AccountPublicKeys;
  receiverPublicKeys: AccountPublicKeys;
  /**
   * The asset's state, from the chain's current `confidentialAssets.keys(assetId)` and frozen
   * flag. Not freed here: the caller owns it.
   */
  assetState: AssetState;
}

export interface ICreateSettlementParams {
  legs: ISettlementLeg[];
  /** Optional memo, stored as its UTF-8 bytes (a `0x…` string is text, never hex). */
  memo?: string;
  polkadotApi: ApiPromise;
  /** Builds the proof (`dartWorker.api()` in the browser; no unlock needed). */
  dart: DartKeylessApi;
  submitTransaction: SubmitTransaction;
  onEncrypting?: () => void;
  onSubmitting?: () => void;
}

export interface CreateSettlementResult extends TransactionResult {
  /** Settlement reference (0x hex of its 32 bytes). */
  settlementId: string;
  /** The memo as text (`memoText()`), `undefined` if it isn't valid UTF-8. */
  memo?: string;
  /** Number of legs in the settlement. */
  legCount: number;
  /** The asset tree root block the proof was built against. */
  rootBlock: number;
  /** The mapped outcome (`unknown` only because no account state was updated). */
  outcome: TxOutcome;
  /** The public record: memo, legs' encrypted sizes, the creator. */
  chainRecord: ChainRecord;
}

// ============================================================================
// Errors
// ============================================================================

/**
 * The settlement's transaction may or may not have landed. Carries the reference the proof
 * fixed, so that the caller can record it and look it up on chain
 * (`confidentialAssets.settlementState(settlementRef)`).
 */
export class SettlementOutcomeUnknownError extends TransactionOutcomeUnknownError {
  readonly settlementRef: string;
  constructor(settlementRef: string, cause: TransactionOutcomeUnknownError) {
    super();
    this.name = 'SettlementOutcomeUnknownError';
    this.message = cause.message;
    this.settlementRef = settlementRef;
  }
}

// ============================================================================
// Helper Functions
// ============================================================================

/** The settlement reference of the `SettlementCreated` event, or null. */
export function extractSettlementId(
  events: EventRecord[],
  polkadotApi: ApiPromise,
): string | null {
  for (const { event } of events) {
    if (polkadotApi.events.confidentialAssets.SettlementCreated.is(event)) {
      return event.data.settlementRef.toHex();
    }
  }
  return null;
}

// ============================================================================
// Main Function
// ============================================================================

/**
 * Create a confidential asset settlement instruction.
 *
 * @throws Error if there is no leg, DartWasmError from the builder (`InvalidInput` for a bad
 *   amount, `ProofFailed`), the refusal error, or SettlementOutcomeUnknownError (a
 *   TransactionOutcomeUnknownError carrying `settlementRef`)
 */
export async function createSettlement(
  params: ICreateSettlementParams,
): Promise<CreateSettlementResult> {
  const {
    legs,
    memo = '',
    polkadotApi,
    dart,
    submitTransaction,
    onEncrypting,
    onSubmitting,
  } = params;

  if (legs.length === 0) {
    throw new Error('At least one leg is required');
  }

  onEncrypting?.();

  const { proofHex, settlementRef, memoText, legCount, rootBlock } =
    await buildSettlementProof({ legs, memo, polkadotApi, dart });

  onSubmitting?.();
  const tx = polkadotApi.tx.confidentialAssets.createSettlement(proofHex);
  let submitted: Awaited<ReturnType<typeof submitWithoutState>>;
  try {
    submitted = await submitWithoutState(
      () =>
        submitTransaction({ tx, tag: 'confidentialAssets.createSettlement' }),
      polkadotApi,
    );
  } catch (err) {
    if (err instanceof TransactionOutcomeUnknownError) {
      throw new SettlementOutcomeUnknownError(settlementRef, err);
    }
    throw err;
  }
  const { result, outcome } = submitted;
  const settlementId =
    extractSettlementId(result.events, polkadotApi) ?? settlementRef;
  const chainRecord = recordOf(
    envelopeOf('createSettlement', result, polkadotApi),
    { bytes: hexByteLength(proofHex), count: 1 },
    [],
    settlementDetailsOf('createSettlement', result.events, polkadotApi, {
      settlementId,
      memo: memoText ?? null,
      rootBlock,
    }),
  );

  return {
    ...result,
    settlementId,
    memo: memoText,
    legCount,
    rootBlock,
    outcome,
    chainRecord,
  };
}
