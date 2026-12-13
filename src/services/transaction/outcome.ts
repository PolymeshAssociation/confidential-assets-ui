/**
 * Transaction outcome mapping
 *
 * Every proof that updates an account leaves a pending state in its `AccountAssetState`. The
 * transaction's outcome decides what happens to it (dart-wasm README "Pending state"):
 *
 * - `success`: the transaction is in a block and succeeded. Commit the pending state with the
 *   leaf index and commitment of its `ConfidentialAssets.AccountStateUpdated` event.
 * - `refused`: nothing changed on chain. The chain refused it (in a block with a dispatch
 *   error), or it was never sent (signature rejected, or the node refused it from its pool).
 *   Discard the pending state.
 * - `unknown`: it may have landed (connection lost, dropped, not finalized, in a block without
 *   its event). Keep the pending state and resync later.
 *
 * Everything here is pure, so services (and tests) can reuse it.
 */

import { chainErrorMessage, errorText } from '@/utils/error';
import type { ApiPromise } from '@polkadot/api';
import type { EventRecord } from '@polkadot/types/interfaces';
import type { SpRuntimeDispatchError } from '@polkadot/types/lookup';
import { findAccountStateUpdated } from './events';
import type { TransactionResult } from './types';

export type TxOutcome =
  | { kind: 'success'; leafIndex: bigint; commitment: string }
  | {
      kind: 'refused';
      error?: string;
      /**
       * The refusal was seen in a block that wasn't finalized yet. If that block is retracted,
       * the extrinsic can still succeed on another fork, so the discarded update is shelved.
       */
      beforeFinality?: boolean;
    }
  | { kind: 'unknown'; error?: string };

/** How far a submission got, as the submitter saw it. */
export type TxSubmission =
  /** Nothing reached the chain: the signature was refused, or the node refused the extrinsic. */
  | { stage: 'notSent'; error: string; userRejected?: boolean }
  /**
   * In a block (finalized when the submitter waits for finality), with the extrinsic's events.
   * `finalized: false` marks a failure reported from a block that wasn't finalized yet.
   */
  | {
      stage: 'included';
      events: EventRecord[];
      error?: string;
      finalized?: boolean;
    }
  /** Sent, but its fate is unknown: connection lost, dropped, usurped, finality timeout, ... */
  | { stage: 'lost'; error: string };

/**
 * Thrown by the transaction submitter for every failure after it started signing. The
 * `submission` says how far the transaction got. Any other error thrown by a submitter means
 * the transaction was never sent.
 */
export class TransactionError extends Error {
  readonly submission: TxSubmission;

  constructor(submission: TxSubmission, message?: string) {
    super(message ?? submission.error ?? 'Transaction failed');
    this.name = 'TransactionError';
    this.submission = submission;
  }
}

export function isTransactionError(err: unknown): err is TransactionError {
  return err instanceof TransactionError;
}

/**
 * Thrown by a service when the outcome of its transaction is unknown: it may have landed. A
 * state-spending service kept the local state, flagged `pendingUnknown`, and the state check
 * (`resolveAccountStates`) resolves it against the chain.
 */
export class TransactionOutcomeUnknownError extends Error {
  constructor(detail?: string) {
    super(
      `Transaction outcome unknown: it may have landed on chain, so nothing was undone. The saved state is checked against the chain automatically.${detail ? ` (${detail})` : ''}`,
    );
    this.name = 'TransactionOutcomeUnknownError';
  }
}

/**
 * The chain refused a transaction in a block (the fee was paid). The base of the services'
 * refusal errors; match on `dispatchError`, never on the message.
 */
export class ChainRefusedError extends Error {
  /** The dispatch error's pallet: `confidentialAssets`. */
  readonly section: string;
  /** The dispatch error's name, without its pallet: `NullifierAlreadyUsed`. */
  readonly dispatchError: string;

  constructor(
    message: string,
    refusal: { section: string; name: string },
    cause: unknown,
  ) {
    super(message, { cause });
    this.section = refusal.section;
    this.dispatchError = refusal.name;
  }
}

/** The refusal a `ChainRefusedError` carries: the dispatch error's pallet and name. */
export function refusalOf(err: ChainRefusedError): {
  section: string;
  name: string;
} {
  return { section: err.section, name: err.dispatchError };
}

/** Human-readable message for a dispatch error. Known confidential-asset errors get user copy. */
export function dispatchErrorMessage(
  dispatchError: SpRuntimeDispatchError | undefined,
  polkadotApi: ApiPromise,
): string {
  if (!dispatchError) return 'Transaction failed on-chain';

  if (dispatchError.isModule) {
    try {
      const decoded = polkadotApi.registry.findMetaError(
        dispatchError.asModule as Parameters<
          typeof polkadotApi.registry.findMetaError
        >[0],
      );
      const known =
        decoded.section === 'confidentialAssets'
          ? chainErrorMessage(decoded.name)
          : undefined;
      const docs = decoded.docs.join(' ').trim();
      return known
        ? `${known} (${decoded.section}.${decoded.name})`
        : `${decoded.section}.${decoded.name}${docs ? `: ${docs}` : ''}`;
    } catch {
      return `Module error: ${String(dispatchError.asModule)}`;
    }
  }

  if (dispatchError.isBadOrigin) {
    return 'Bad origin: The transaction origin is not valid';
  }
  if (dispatchError.isCannotLookup) {
    return 'Cannot lookup: Failed to lookup some data';
  }
  if (dispatchError.isOther) return 'Other error: An unknown error occurred';
  if (dispatchError.isToken) {
    return `Token error: ${dispatchError.asToken?.toString() || 'Unknown token error'}`;
  }
  if (dispatchError.isArithmetic) {
    return `Arithmetic error: ${dispatchError.asArithmetic?.toString() || 'Unknown arithmetic error'}`;
  }
  if (dispatchError.isTransactional) {
    return `Transactional error: ${dispatchError.asTransactional?.toString() || 'Unknown transactional error'}`;
  }
  return dispatchError.toString() || 'Transaction failed on-chain';
}

/** The dispatch error message of a failed extrinsic's events, or undefined if it succeeded. */
export function extrinsicFailure(
  events: EventRecord[],
  polkadotApi: ApiPromise,
): string | undefined {
  for (const { event } of events) {
    if (polkadotApi.events.system.ExtrinsicFailed.is(event)) {
      return dispatchErrorMessage(event.data.dispatchError, polkadotApi);
    }
  }
  return undefined;
}

/**
 * The module error of a refusal the chain made in a block, or undefined for anything else: a
 * transaction never sent or lost, an error that is not a `TransactionError`, a dispatch error
 * that is not a module error, or one the registry can't decode. Decoded from the
 * `system.ExtrinsicFailed` event (`registry.findMetaError`), never from a message.
 */
export function refusedDispatchError(
  err: unknown,
  polkadotApi: ApiPromise,
): { section: string; name: string } | undefined {
  if (!isTransactionError(err) || err.submission.stage !== 'included') {
    return undefined;
  }
  for (const { event } of err.submission.events) {
    if (!polkadotApi.events.system.ExtrinsicFailed.is(event)) continue;
    const dispatchError = event.data.dispatchError;
    if (!dispatchError?.isModule) return undefined;
    try {
      const decoded = polkadotApi.registry.findMetaError(
        dispatchError.asModule as Parameters<
          typeof polkadotApi.registry.findMetaError
        >[0],
      );
      return { section: decoded.section, name: decoded.name };
    } catch {
      return undefined;
    }
  }
  return undefined;
}

// JSON-RPC error codes with which a node refuses an extrinsic from its pool: it never entered
// the pool, so it can't land. 1013 (already imported) is missing on purpose: the extrinsic is
// in the pool and may land.
const POOL_REFUSAL_CODES = ['1010', '1011', '1012', '1014', '1015', '1016'];

/**
 * How far a transaction got when `signAndSend` rejected. Before the signature exists nothing
 * was sent. After it, a pool refusal means nothing was sent, and anything else (connection
 * errors, unknown errors) may have reached the node.
 */
export function classifySendError(
  message: string,
  signed: boolean,
): 'notSent' | 'lost' {
  if (!signed) return 'notSent';
  const code = /^(\d{4})\b/.exec(message.trim())?.[1];
  if (code && POOL_REFUSAL_CODES.includes(code)) return 'notSent';
  return 'lost';
}

/** True when an error message is a wallet's "user rejected / cancelled" signature refusal. */
export function isUserRejection(message: string | undefined): boolean {
  return !!message && /cancel+ed|rejected/i.test(message);
}

/** Maps a submission to the outcome that decides an account state's pending state. */
export function toTxOutcome(
  submission: TxSubmission,
  polkadotApi: ApiPromise,
): TxOutcome {
  switch (submission.stage) {
    case 'notSent':
      return { kind: 'refused', error: submission.error };
    case 'lost':
      return { kind: 'unknown', error: submission.error };
    case 'included': {
      const failure = extrinsicFailure(submission.events, polkadotApi);
      if (failure !== undefined) {
        return {
          kind: 'refused',
          error: failure,
          ...(submission.finalized === false ? { beforeFinality: true } : {}),
        };
      }
      try {
        const { leafIndex, commitment } = findAccountStateUpdated(
          submission.events,
          polkadotApi,
        );
        return { kind: 'success', leafIndex, commitment };
      } catch (err) {
        return {
          kind: 'unknown',
          error: errorText(err),
        };
      }
    }
  }
}

/**
 * The outcome of a submitter's rejection. A `TransactionError` carries how far the transaction
 * got; any other error was thrown before anything was sent (no wallet, no key selected, ...).
 */
export function outcomeFromError(
  err: unknown,
  polkadotApi: ApiPromise,
): TxOutcome {
  if (isTransactionError(err)) return toTxOutcome(err.submission, polkadotApi);
  return {
    kind: 'refused',
    error: errorText(err),
  };
}

/**
 * Throws for an outcome that is not `success`: the submission error (or an Error with the
 * outcome's copy) when refused, `TransactionOutcomeUnknownError` when unknown.
 */
export function throwUnlessSucceeded(
  outcome: TxOutcome,
  error?: unknown,
): asserts outcome is Extract<TxOutcome, { kind: 'success' }> {
  if (outcome.kind === 'refused') {
    throw error ?? new Error(outcome.error ?? 'Transaction refused');
  }
  if (outcome.kind === 'unknown') {
    throw new TransactionOutcomeUnknownError(outcome.error);
  }
}

/** Runs a submitter and maps whatever happens to a `TxOutcome`. Never throws. */
export async function submitForOutcome(
  submit: () => Promise<TransactionResult>,
  polkadotApi: ApiPromise,
): Promise<{
  outcome: TxOutcome;
  result?: TransactionResult;
  error?: unknown;
}> {
  try {
    const result = await submit();
    return {
      outcome: toTxOutcome(
        { stage: 'included', events: result.events },
        polkadotApi,
      ),
      result,
    };
  } catch (error) {
    return { outcome: outcomeFromError(error, polkadotApi), error };
  }
}
