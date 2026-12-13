/**
 * Settlement Service Helpers
 *
 * Common utilities shared across settlement services: leg queries, the leg check object, the
 * shared flow of every leg proof that spends an account state, and the submission of a
 * settlement transaction that spends none.
 */

import { saveAccountAssetState } from '@/services/storage/assetStorage';
import { readAccountStateUpdates } from '@/services/transaction/events';
import type { TxOutcome } from '@/services/transaction/outcome';
import {
  ChainRefusedError,
  TransactionOutcomeUnknownError,
  refusedDispatchError,
  submitForOutcome,
  throwUnlessSucceeded,
} from '@/services/transaction/outcome';
import type {
  SubmitTransaction,
  TransactionResult,
} from '@/services/transaction/types';
import type { AccountAssetStateRecord } from '@/types/asset';
import { parseAssetId } from '@/utils/assetId';
import { errorText } from '@/utils/error';
import { hexByteLength } from '@/utils/hex';
import { LEG_PROOF_KINDS } from '@/workers/dartProtocol';
import type { ApiPromise } from '@polkadot/api';
import type { SubmittableExtrinsic } from '@polkadot/api/types';
import type { ISubmittableResult } from '@polkadot/types/types';
import type {
  BalanceLike,
  LegCheck,
  LegRef,
  TransitionKind,
} from '@polymesh/dart-wasm';
import { readLegBytes } from '../chainReads';
import type { ChainRecord } from '../chainRecord';
import {
  chainCallOfTag,
  envelopeOf,
  matchUpdateEvent,
  recordOf,
  stateUpdate,
} from '../chainRecord';
import type { DartApi, LegStateProofKind } from '../dartApi';
import { submitWithPendingState } from '../helpers';
import {
  buildStateProof,
  flagStaleAfterRefusal,
  openSpendableState,
  requireLeafIndex,
} from '../spendableState';
import { assertStateCurrent } from '../stateHealth';
import { withStateLock } from '../stateLock';

// ============================================================================
// Types
// ============================================================================

/** A leg amount as the services take it: a `bigint`, a safe integer or a decimal string. */
export type LegAmount = string | number | bigint;

/**
 * Result of a settlement operation that spends an account state.
 *
 * `accountAssetState` is the settled record, already persisted (`persistState`).
 */
export interface SettlementOperationResult extends TransactionResult {
  accountAssetState: AccountAssetStateRecord;
  /** The account's balance after the operation, in the smallest unit. */
  balance: bigint;
  /** The public record of this transaction (display data). */
  chainRecord: ChainRecord;
}

/** Optional steps of `runLegStateProof`. */
export interface LegStateProofHooks {
  /**
   * Runs under the state lock, after `assertSpendable` and `assertStateCurrent`, before the leg
   * is read. Throw to stop before any proof is built: nothing is persisted or sent.
   */
  beforeProof?: () => Promise<void>;
}

/** Parameters shared by every leg proof that spends an account state. */
export interface LegStateProofParams {
  /** Settlement reference (32 bytes as hex). */
  settlementId: string;
  /** Leg index in the settlement. */
  legId: number;
  /** Asset ID of the leg (decimal string). The proof refuses a leg of another asset. */
  assetId: string;
  /**
   * Optional amount to check the leg against (from an earlier decryption). A leg with another
   * amount throws `AmountMismatch`. `0` is a valid amount.
   */
  amount?: LegAmount | null;
  /** The stored account asset state record of this account for `assetId`. */
  record: AccountAssetStateRecord;
  polkadotApi: ApiPromise;
  /** The holder of the account's keys (the DART worker in the browser). */
  dart: DartApi;
  submitTransaction: SubmitTransaction;
  /**
   * Persists the account state record. Defaults to `saveAccountAssetState`. Called with the
   * pending state (flagged `pendingUnknown`) before submitting, and with the settled state after.
   */
  persistState?: (record: AccountAssetStateRecord) => void;
  onBuildingProof?: () => void;
  onSubmitting?: () => void;
}

// ============================================================================
// Errors
// ============================================================================

/**
 * Message of `NotInvolvedInLegError`. Match on the class (or a `DecryptedLegResult`'s
 * `not-involved` status), not on this text.
 */
export const NOT_INVOLVED_MESSAGE =
  'Failed to decrypt leg. You are not involved in this transfer leg.';

/**
 * The chain refused a leg proof's transaction in a block (the fee was paid). The pending state
 * was discarded; on `NullifierAlreadyUsed` the record was also flagged `stale`. The message is
 * the refusal's own; the original error is the `cause`. Match on `dispatchError`.
 */
export class LegProofRefusedError extends ChainRefusedError {
  readonly kind: LegStateProofKind;

  constructor(
    kind: LegStateProofKind,
    refusal: { section: string; name: string },
    cause: unknown,
  ) {
    super(errorText(cause), refusal, cause);
    this.name = 'LegProofRefusedError';
    this.kind = kind;
  }
}

/** Thrown when the account is neither party, mediator nor auditor of a leg. */
export class NotInvolvedInLegError extends Error {
  constructor() {
    super(NOT_INVOLVED_MESSAGE);
    this.name = 'NotInvolvedInLegError';
  }
}

// ============================================================================
// Values
// ============================================================================

/**
 * The `LegCheck` of a leg proof. `amount` is checked only when given; `0`/`0n` is a real
 * amount (zero-amount legs are valid), only `null`/`undefined` skip the check.
 */
export function legCheck(
  assetId: string | number,
  amount?: LegAmount | null,
): LegCheck {
  const check: LegCheck = { assetId: parseAssetId(assetId) };
  if (amount !== undefined && amount !== null) {
    check.amount = amount as BalanceLike;
  }
  return check;
}

/** The `LegRef` of a leg proof. */
export function legRef(settlementId: string, legId: number): LegRef {
  return { settlementRef: settlementId, legId };
}

// ============================================================================
// Leg Queries
// ============================================================================

/**
 * Query an encrypted settlement leg from chain (`confidentialAssets.settlementLegs`): the
 * storage value's SCALE encoding (length prefix + payload), as `SettlementLegEncrypted.fromBytes`
 * expects. A copy, owning its buffer. A malformed leg fails where it is decoded (in the worker),
 * with DartWasmError `DecodeFailed`.
 * @throws Error if the leg is not on chain (never created, or pruned after finalization)
 */
export async function queryEncryptedLegBytes(
  polkadotApi: ApiPromise,
  settlementId: string,
  legId: number,
): Promise<Uint8Array> {
  const bytes = await readLegBytes(polkadotApi, settlementId, legId);
  if (bytes === null) {
    throw new Error(`Settlement leg not found: ${settlementId}/${legId}`);
  }
  return bytes;
}

/** The leg indices of a settlement that are still on chain, ascending. */
export async function querySettlementLegIds(
  polkadotApi: ApiPromise,
  settlementId: string,
): Promise<number[]> {
  const entries =
    await polkadotApi.query.confidentialAssets.settlementLegs.entries(
      settlementId,
    );
  return entries.map(([key]) => key.args[1].toNumber()).sort((a, b) => a - b);
}

// ============================================================================
// Submission
// ============================================================================

/**
 * Submits a settlement transaction that spends no account state (create, mediator
 * affirmation), with the outcome mapping of `submitForOutcome`.
 *
 * Such a transaction emits no `AccountStateUpdated` event, so an included transaction without a
 * dispatch error is a success here, although `toTxOutcome` calls it `unknown`.
 *
 * @throws the submission error (or an Error with the dispatch error's copy) when refused
 * @throws TransactionOutcomeUnknownError when the transaction may or may not have landed
 */
export async function submitWithoutState(
  submit: () => Promise<TransactionResult>,
  polkadotApi: ApiPromise,
): Promise<{ result: TransactionResult; outcome: TxOutcome }> {
  const { outcome, result, error } = await submitForOutcome(
    submit,
    polkadotApi,
  );
  if (outcome.kind !== 'refused' && result) return { result, outcome };
  throwUnlessSucceeded(outcome, error);
  // Not reached: an outcome without a result is refused or unknown.
  throw new TransactionOutcomeUnknownError();
}

/**
 * The transaction of a leg proof kind and its tag (`confidentialAssets.<call>`). Its builder is
 * in the worker (`dartHandler.ts`).
 */
function legProofTx(
  api: ApiPromise,
  kind: LegStateProofKind,
  proofHex: string,
): {
  tx: SubmittableExtrinsic<'promise', ISubmittableResult>;
  tag: string;
} {
  const { call } = LEG_PROOF_KINDS[kind];
  return {
    tx: api.tx.confidentialAssets[call](proofHex),
    tag: `confidentialAssets.${call}`,
  };
}

/**
 * The shared flow of the eight leg proofs that spend an account state:
 * 1. restore the state and refuse a state whose last outcome is unknown (`assertSpendable`) or
 *    whose nullifier the finalized chain has recorded (`assertStateCurrent`); then run
 *    `hooks.beforeProof` (a chain check that stops before any proof is built);
 * 2. query the encrypted leg and the account's leaf path data (the path is built in the worker);
 * 3. build the proof in the worker (`dartHandler.ts`, `{ settlementRef, legId }`,
 *    `{ assetId, amount? }`), which returns the state with its pending update;
 * 4. submit with `submitWithPendingState`: the pending state is persisted flagged before
 *    sending, then committed (success), discarded (refused) or kept flagged (unknown).
 *
 * A refusal in a block is thrown as `LegProofRefusedError`, named by its dispatch error and
 * keeping the message (the chain's copy, `dispatchErrorMessage`). On `NullifierAlreadyUsed`
 * the state was spent elsewhere: the record is persisted flagged `stale`, so no second proof
 * (and fee) is built on it until the state check (`resolveAccountStates`) has run.
 *
 * Runs under the account state's lock (`withStateLock`): read `record` right before calling,
 * with no `await` in between.
 *
 * @throws StateInUseError if another action holds this account state
 * @throws StateNotSpendableError before any proof is built
 * @throws StateStaleError before any proof is built (the record is saved flagged `stale`)
 * @throws the chain error if the state can't be checked (nothing changed)
 * @throws DartWasmError from the proof builder (`AssetMismatch`, `AmountMismatch`,
 *   `DecryptFailed`, `ProofFailed`, ...); the state is left as it was
 * @throws whatever `hooks.beforeProof` throws, before any proof is built (nothing changed)
 * @throws LegProofRefusedError when the chain refused the transaction in a block
 * @throws the submission error when it was never sent (wallet refusal, pool refusal),
 *   TransactionOutcomeUnknownError or CommitmentMismatch
 */
export async function runLegStateProof(
  kind: LegStateProofKind,
  params: LegStateProofParams,
  hooks?: LegStateProofHooks,
): Promise<SettlementOperationResult> {
  const {
    settlementId,
    legId,
    assetId,
    amount,
    record,
    polkadotApi,
    dart,
    submitTransaction,
    persistState = saveAccountAssetState,
    onBuildingProof,
    onSubmitting,
  } = params;
  const check = legCheck(assetId, amount);

  // One action at a time on this account state (taken before the first await).
  return withStateLock(record.accountPublicKey, record.assetId, async () => {
    let state = openSpendableState(record);
    try {
      await assertStateCurrent({ polkadotApi, record, state, persistState });

      const currentLeafIndex = requireLeafIndex(state);
      await hooks?.beforeProof?.();

      onBuildingProof?.();
      const legBytes = await queryEncryptedLegBytes(
        polkadotApi,
        settlementId,
        legId,
      );
      let built: Awaited<ReturnType<DartApi['legStateProof']>>;
      ({ state, built } = await buildStateProof({
        dart,
        polkadotApi,
        state,
        leafIndex: currentLeafIndex,
        build: ({ stateBytes, pathBytes }) =>
          dart.legStateProof({
            kind,
            stateBytes,
            pathBytes,
            legRef: legRef(settlementId, legId),
            legBytes,
            check,
          }),
      }));
      const { proofHex, transition, publicValues } = built;

      onSubmitting?.();
      const { tx, tag } = legProofTx(polkadotApi, kind, proofHex);
      // The last record written, to flag it `stale` after a NullifierAlreadyUsed refusal.
      let last: AccountAssetStateRecord | undefined;
      const persist = (r: AccountAssetStateRecord) => {
        persistState(r);
        last = r;
      };
      let submitted: Awaited<ReturnType<typeof submitWithPendingState>>;
      try {
        submitted = await submitWithPendingState({
          record,
          state,
          persistState: persist,
          submit: ({ onSigned }) => submitTransaction({ tx, tag, onSigned }),
          polkadotApi,
          transition,
        });
      } catch (err) {
        const refusal = refusedDispatchError(err, polkadotApi);
        if (!refusal) throw err;
        flagStaleAfterRefusal({ refusal, last, persistState });
        throw new LegProofRefusedError(kind, refusal, err);
      }
      const { result, record: settledRecord } = submitted;
      const chainRecord = legProofRecord({
        tag,
        result,
        polkadotApi,
        proofHex,
        transition,
        publicValues,
        legRef: { settlementId, legId },
      });

      return {
        ...result,
        accountAssetState: settledRecord,
        balance: state.balance(),
        chainRecord,
      };
    } finally {
      state.free();
    }
  });
}

/**
 * The public record of a stand-alone leg proof's transaction: its envelope and its one update,
 * matched to its `AccountStateUpdated` event by nullifier. Display data only.
 */
export function legProofRecord(params: {
  tag: string;
  result: TransactionResult;
  polkadotApi: ApiPromise;
  proofHex: string;
  transition: { kind: TransitionKind; rootBlock: number };
  publicValues: { nullifier: string; updatedCommitment: string };
  legRef: { settlementId: string; legId: number };
}): ChainRecord {
  const { result, polkadotApi, publicValues, transition } = params;
  const call = chainCallOfTag(params.tag);
  if (!call) throw new Error(`Not a confidential call: ${params.tag}`);
  const events = readAccountStateUpdates(result.events, polkadotApi);
  return recordOf(
    envelopeOf(call, result, polkadotApi),
    { bytes: hexByteLength(params.proofHex), count: 1 },
    [
      stateUpdate({
        kind: transition.kind,
        publicValues,
        rootBlock: transition.rootBlock,
        legRef: params.legRef,
        event: matchUpdateEvent(events, { nullifier: publicValues.nullifier }),
      }),
    ],
    null,
  );
}
