/**
 * Confidential Service Helpers
 *
 * Common utilities shared across confidential services
 */

import type { TxOutcome } from '@/services/transaction/outcome';
import {
  TransactionOutcomeUnknownError,
  extrinsicFailure,
  submitForOutcome,
  throwUnlessSucceeded,
} from '@/services/transaction/outcome';
import type {
  SignedInfo,
  TransactionResult,
} from '@/services/transaction/types';
import type {
  AccountAssetStateRecord,
  AccountStateStatus,
  PendingTxInfo,
  ShelvedUpdate,
} from '@/types/asset';
import { errorText, isDartError } from '@/utils/error';
import type { ApiPromise } from '@polkadot/api';
import type { EventRecord } from '@polkadot/types/interfaces';
import { base64Decode, base64Encode } from '@polkadot/util-crypto';
import type { TransitionKind } from '@polymesh/dart-wasm';
import { AccountAssetState } from '@polymesh/dart-wasm';
import {
  OUTCOME_PENDING_MESSAGE,
  STALE_STATE_MESSAGE,
  StateNotSpendableError,
  StateStaleError,
} from './stateErrors';

// ============================================================================
// State Management
// ============================================================================

/**
 * Restore account asset state from base64-encoded bytes
 * @param stateBytes - Base64-encoded `AccountAssetState.toBytes()`
 * @returns Restored AccountAssetState instance (the caller must `free()` it)
 * @throws DartWasmError `UnsupportedStateVersion` for bytes saved by a pre-v1 build,
 *   `DecodeFailed` / `TrailingBytes` for corrupted bytes
 */
export function restoreAccountAssetState(
  stateBytes: string,
): AccountAssetState {
  return AccountAssetState.fromBytes(base64Decode(stateBytes));
}

/** `state.toBytes()` as base64, the form stored in `AccountAssetStateRecord.stateBytes`. */
function exportStateBytes(state: AccountAssetState): string {
  return base64Encode(state.toBytes());
}

// ============================================================================
// Transaction outcome
// ============================================================================

/** The part of `AccountAssetState` that settling an outcome touches. */
export type PendingStateHolder = Pick<
  AccountAssetState,
  'commitPendingState' | 'discardPendingState'
>;

/**
 * Applies a transaction's outcome to the state's pending state:
 * - `success`: `commitPendingState(leafIndex, commitment)` (throws `CommitmentMismatch` if the
 *   event is not for this state's pending state, changing nothing);
 * - `refused` (the chain refused it, or it was never sent): `discardPendingState()`;
 * - `unknown`: keeps the pending state. Flag the record `pendingUnknown` (see `settleRecord`).
 */
export function settleOutcome(
  state: PendingStateHolder,
  outcome: TxOutcome,
): void {
  switch (outcome.kind) {
    case 'success':
      state.commitPendingState(outcome.leafIndex, outcome.commitment);
      return;
    case 'refused':
      state.discardPendingState();
      return;
    case 'unknown':
      return;
  }
}

/**
 * Settles `outcome` on `state` and returns the record to persist: the state's new bytes and
 * leaf index, flagged `pendingUnknown` when the outcome is unknown or the commit failed (the
 * pending state is then kept, and `error` holds the commit error). Persist the record even
 * when `error` is set.
 *
 * A flagged result keeps `pendingTx` (default `record.pendingTx`) and the record's shelf; a
 * refusal keeps the shelf only; a success drops both (the committed update spent the nullifier
 * every shelved proof needs). A refusal seen before finality (`beforeFinality`) also shelves the
 * discarded update, as the state check does at an era's end: if its block is retracted and the
 * extrinsic succeeds on another fork, the check restores and commits it (rule A2).
 */
export function settleRecord(
  record: AccountAssetStateRecord,
  state: AccountAssetState,
  outcome: TxOutcome,
  pendingTx: PendingTxInfo | undefined = record.pendingTx,
): { record: AccountAssetStateRecord; error?: unknown } {
  const shelf =
    outcome.kind === 'refused' && outcome.beforeFinality && pendingTx
      ? shelvePendingUpdate(record, state, pendingTx)
      : (record.shelved ?? []);
  let error: unknown;
  try {
    settleOutcome(state, outcome);
  } catch (err) {
    error = err;
  }
  const pendingUnknown = outcome.kind === 'unknown' || error !== undefined;
  const flags: StateRecordFlags = pendingUnknown
    ? { pendingUnknown, pendingTx, shelved: record.shelved }
    : outcome.kind === 'refused'
      ? { shelved: shelf }
      : {};
  return {
    record: stateRecord(record, state, flags),
    error,
  };
}

/**
 * The record's shelf with `state`'s pending update added (newest last, at most `MAX_SHELVED`):
 * the state's bytes still holding it, its `pendingCommitment()`, and the proof's kind and root
 * block. Call it before discarding the update. If the state holds no pending update, the shelf
 * is returned unchanged. The state check restores and commits a shelved update whose commitment
 * later turns up as a leaf (rule A2), and prunes it once its proof expired.
 */
export function shelvePendingUpdate(
  record: Pick<AccountAssetStateRecord, 'shelved'>,
  state: Pick<AccountAssetState, 'pendingCommitment' | 'toBytes'>,
  pendingTx: Pick<PendingTxInfo, 'kind' | 'rootBlock'>,
): ShelvedUpdate[] {
  const shelf = record.shelved ?? [];
  const commitment = state.pendingCommitment();
  if (!commitment) return shelf;
  return [
    ...shelf,
    {
      stateBytes: base64Encode(state.toBytes()),
      commitment,
      kind: pendingTx.kind,
      rootBlock: pendingTx.rootBlock,
      shelvedAt: Date.now(),
    },
  ].slice(-MAX_SHELVED);
}

/**
 * Call before building any proof from `state`. Throws `StateStaleError` for a record the chain
 * showed as spent (`stale`), and `StateNotSpendableError` when the record is flagged
 * `pendingUnknown` or the state still holds a pending update: a new proof would replace that
 * update or spend its nullifier a second time (NullifierAlreadyUsed, desync). Then call
 * `assertStateCurrent`, which asks the chain.
 */
export function assertSpendable(
  record: Pick<AccountAssetStateRecord, 'pendingUnknown' | 'stale'>,
  state: Pick<AccountAssetState, 'hasPendingState'>,
): void {
  if (record.stale) throw new StateStaleError();
  if (record.pendingUnknown || state.hasPendingState()) {
    throw new StateNotSpendableError();
  }
}

/** Hooks `submitWithPendingState` passes to its submitter. */
export interface SubmitHooks {
  /**
   * Call once the wallet has signed, before the extrinsic is sent (`signAndWatch`'s
   * `onSigned`). If it throws, don't send. A submitter that can't tell when signing ends must
   * call it before it starts signing.
   */
  onSigned: (info?: SignedInfo) => void;
}

/**
 * Thrown by `submitWithPendingState` when the outcome is known but the settled state could not
 * be saved (e.g. storage is full). The record saved before stays, flagged `pendingUnknown`, so
 * nothing builds a proof from a stale state; the outcome itself is lost on this device.
 */
export class StatePersistError extends Error {
  readonly outcomeKind: TxOutcome['kind'];

  constructor(outcomeKind: TxOutcome['kind'], cause: unknown) {
    const detail = errorText(cause);
    super(
      `The transaction ${outcomeKind === 'success' ? 'succeeded' : outcomeKind === 'refused' ? 'was refused' : 'has an unknown outcome'}, but the updated account state could not be saved on this device (${detail}). The saved state stays marked "Outcome unknown".`,
      { cause },
    );
    this.name = 'StatePersistError';
    this.outcomeKind = outcomeKind;
  }
}

export interface SubmitWithPendingStateParams {
  /** The stored record the state was restored from (its flag is ignored). */
  record: AccountAssetStateRecord;
  /** The state holding the proof's pending state. Not freed here. */
  state: AccountAssetState;
  /** Saves a record (e.g. `saveAccountAssetState`). Called before and after submitting. */
  persistState: (record: AccountAssetStateRecord) => void;
  /**
   * Submits the proof's extrinsic and calls `hooks.onSigned` once it is signed, e.g.
   * `({ onSigned }) => submitTransaction({ tx, tag, onSigned })`.
   */
  submit: (hooks: SubmitHooks) => Promise<TransactionResult>;
  polkadotApi: ApiPromise;
  /**
   * The proof's `updateKind()` and `rootBlock()`, saved in the record's `pendingTx` so that an
   * unknown outcome can later be resolved against the chain (`resolveAccountStates`).
   */
  transition: { kind: TransitionKind; rootBlock: number };
}

export interface SubmitWithPendingStateResult {
  result: TransactionResult;
  /** The committed record, already persisted. */
  record: AccountAssetStateRecord;
  leafIndex: bigint;
  commitment: string;
}

/**
 * Submits a transaction whose proof left a pending state in `state`, keeping storage safe at
 * every step:
 * 1. persists the state with its pending update, flagged `pendingUnknown` and
 *    `awaitingSignature`, with `pendingTx: { kind, rootBlock }`, before the wallet is asked to
 *    sign: if the tab closes mid-flight, the guard (`assertSpendable`) refuses a new proof from
 *    it;
 * 2. once signed, before the extrinsic is sent, persists it again without `awaitingSignature`
 *    and with the era's end (`SignedInfo.mortalUntilBlock`) in `pendingTx`: from here the
 *    transaction may land. A record still awaiting a signature after a reload was never sent,
 *    and the resolver (`resolveAccountStates`, rule A6) drops its pending update;
 * 3. submits and maps the outcome (`submitForOutcome`);
 * 4. settles it (`settleRecord`) and persists the settled record, overwriting the others.
 *
 * @returns the committed record on success
 * @throws the persist error from step 1 (nothing was sent)
 * @throws StatePersistError when the settled record can't be saved (the flagged one stays)
 * @throws the submission error when refused (pending state discarded and persisted)
 * @throws TransactionOutcomeUnknownError when unknown (record stays flagged)
 * @throws CommitmentMismatch when the event isn't this state's (record stays flagged)
 */
export async function submitWithPendingState(
  params: SubmitWithPendingStateParams,
): Promise<SubmitWithPendingStateResult> {
  const { record, state, persistState, submit, polkadotApi, transition } =
    params;
  const shelved = record.shelved;
  let pendingTx: PendingTxInfo = {
    kind: transition.kind,
    rootBlock: transition.rootBlock,
  };

  persistState(
    stateRecord(record, state, {
      pendingUnknown: true,
      awaitingSignature: true,
      pendingTx,
      shelved,
    }),
  );

  const { outcome, result, error } = await submitForOutcome(
    () =>
      submit({
        onSigned: (info) => {
          const signedTx = { ...pendingTx, ...info };
          persistState(
            stateRecord(record, state, {
              pendingUnknown: true,
              pendingTx: signedTx,
              shelved,
            }),
          );
          pendingTx = signedTx;
        },
      }),
    polkadotApi,
  );
  const settled = settleRecord(record, state, outcome, pendingTx);
  try {
    persistState(settled.record);
  } catch (err) {
    // Storage keeps the record from before (flagged): safe, but the result is lost here.
    throw new StatePersistError(outcome.kind, err);
  }

  throwUnlessSucceeded(outcome, error);
  if (settled.error) throw settled.error;
  return {
    result: result!,
    record: settled.record,
    leafIndex: outcome.leafIndex,
    commitment: outcome.commitment,
  };
}

/** One account state that a multi-party transaction (an instant settlement) updates. */
export interface PendingParty {
  /** The stored record the state was restored from. */
  record: AccountAssetStateRecord;
  /** The state holding this party's pending update. Not freed here. */
  state: AccountAssetState;
  /** Its proof's `updateKind()` and `rootBlock()`. */
  transition: { kind: TransitionKind; rootBlock: number };
  /**
   * This party's own update in the events of a successful transaction, or undefined when they
   * hold none (e.g. `findInstantAffirmationUpdates` matched by role and leg).
   */
  findUpdate: (
    events: EventRecord[],
  ) => { leafIndex: bigint; commitment: string } | undefined;
}

/** A party after the transaction: its settled record, already persisted. */
export interface SettledParty {
  record: AccountAssetStateRecord;
  /** This party's outcome. */
  outcome: TxOutcome;
  /** A commit error (`CommitmentMismatch`): the record stays flagged `pendingUnknown`. */
  error?: unknown;
}

/**
 * Writes each `next` record in order. If a write throws, writes back the `original` of every
 * record already written, then throws the error.
 *
 * @returns a function that writes every `original` back (each in its own `try`)
 */
export function persistAllOrPutBack(
  writes: {
    next: AccountAssetStateRecord;
    original: AccountAssetStateRecord;
  }[],
  persistState: (record: AccountAssetStateRecord) => void,
): () => void {
  const written: AccountAssetStateRecord[] = [];
  const putBack = () => {
    for (const original of written) {
      try {
        persistState(original);
      } catch {
        // Left flagged as written, which is safe: the state check settles it (A6 discards a
        // record still awaiting a signature; a handed-over one goes when its proof expires).
      }
    }
  };
  try {
    for (const { next, original } of writes) {
      persistState(next);
      written.push(original);
    }
  } catch (err) {
    putBack();
    throw err;
  }
  return putBack;
}

/**
 * `submitWithPendingState` for a transaction that updates several local account states at once
 * (`executeInstantSettlement`). Every party's record is written at each step:
 *
 * | Moment | Written for every party |
 * |---|---|
 * | Before the wallet is asked | Flagged `pendingUnknown` and `awaitingSignature`, with `pendingTx`. If a write throws, the records already written are put back as they were and the error is thrown: nothing was sent. |
 * | `onSigned`, before sending | The same without `awaitingSignature`, with the era's end. One synchronous loop; if a write throws, `onSigned` throws and nothing is sent (`refused`). |
 * | Success | Each party committed from its own event (`findUpdate`). A party without its event, or whose commit throws `CommitmentMismatch`, stays flagged (`unknown`). |
 * | Refused | The same `refused` outcome for all: each pending update discarded (shelved when seen before finality). |
 * | Unknown | Nothing discarded; every record stays flagged with its `pendingTx`. |
 *
 * Each settled record is persisted in its own `try`; the first failure is thrown afterwards as
 * `StatePersistError` (that party's flagged record stays, which is safe).
 *
 * @returns on success (even with flagged parties): the result and every party's settled record
 * @throws the persist error of the first step (nothing was sent)
 * @throws StatePersistError when a settled record can't be saved
 * @throws the submission error when refused; TransactionOutcomeUnknownError when unknown
 */
export async function submitWithPendingStates(params: {
  parties: PendingParty[];
  persistState: (record: AccountAssetStateRecord) => void;
  submit: (hooks: SubmitHooks) => Promise<TransactionResult>;
  polkadotApi: ApiPromise;
}): Promise<{ result: TransactionResult; parties: SettledParty[] }> {
  const { parties, persistState, submit, polkadotApi } = params;
  let pendingTxs: PendingTxInfo[] = parties.map((p) => ({
    kind: p.transition.kind,
    rootBlock: p.transition.rootBlock,
  }));

  persistAllOrPutBack(
    parties.map((p, i) => ({
      next: stateRecord(p.record, p.state, {
        pendingUnknown: true,
        awaitingSignature: true,
        pendingTx: pendingTxs[i],
        shelved: p.record.shelved,
      }),
      original: p.record,
    })),
    persistState,
  );

  const { outcome, result, error } = await submitForOutcome(
    () =>
      submit({
        onSigned: (info) => {
          // No await in this loop: every record says "sent" before the extrinsic is.
          const signed = pendingTxs.map((tx) => ({ ...tx, ...info }));
          parties.forEach((p, i) => {
            persistState(
              stateRecord(p.record, p.state, {
                pendingUnknown: true,
                pendingTx: signed[i],
                shelved: p.record.shelved,
              }),
            );
          });
          pendingTxs = signed;
        },
      }),
    polkadotApi,
  );

  // The transaction succeeded when the submitter resolved without a dispatch error: each party
  // then takes its own event. Otherwise the shared outcome (refused or unknown) is everyone's.
  const succeeded =
    result !== undefined &&
    extrinsicFailure(result.events, polkadotApi) === undefined;
  const settled: SettledParty[] = [];
  let persistError: { kind: TxOutcome['kind']; err: unknown } | undefined;
  parties.forEach((p, i) => {
    let own: TxOutcome = outcome;
    if (succeeded) {
      const update = p.findUpdate(result.events);
      own = update
        ? { kind: 'success', ...update }
        : {
            kind: 'unknown',
            error:
              'The transaction has no AccountStateUpdated event for this account state.',
          };
    }
    const done = settleRecord(p.record, p.state, own, pendingTxs[i]);
    try {
      persistState(done.record);
    } catch (err) {
      persistError ??= { kind: own.kind, err };
    }
    settled.push({
      record: done.record,
      outcome: own,
      ...(done.error !== undefined ? { error: done.error } : {}),
    });
  });
  if (persistError) {
    throw new StatePersistError(persistError.kind, persistError.err);
  }

  if (succeeded) return { result, parties: settled };
  throwUnlessSucceeded(outcome, error);
  // Not reached: without `succeeded`, the shared outcome is refused or unknown.
  throw new TransactionOutcomeUnknownError();
}

/**
 * Most shelved updates a record keeps (newest last). Expired entries are pruned first, so a live
 * one is dropped only after more than this many discards on one state within its proof's
 * lifetime (2 days), each a transaction the user signed.
 */
export const MAX_SHELVED = 16;

/** Flags `stateRecord` writes. Nothing is carried over from the base record implicitly. */
export interface StateRecordFlags {
  pendingUnknown?: boolean;
  /** Only written together with `pendingUnknown`. */
  awaitingSignature?: boolean;
  pendingTx?: PendingTxInfo;
  stale?: boolean;
  /** An empty array is written as absent. */
  shelved?: ShelvedUpdate[];
}

/**
 * A record holding `state`'s current bytes and leaf index, with the base fields of `record` and
 * only the flags given in `flags`.
 */
export function stateRecord(
  record: Omit<
    AccountAssetStateRecord,
    'stateBytes' | 'leafIndex' | 'updatedAt' | keyof StateRecordFlags
  >,
  state: AccountAssetState,
  flags: StateRecordFlags = {},
): AccountAssetStateRecord {
  const { pendingUnknown, awaitingSignature, pendingTx, stale, shelved } =
    flags;
  return {
    version: record.version,
    accountPublicKey: record.accountPublicKey,
    assetId: record.assetId,
    stateBytes: exportStateBytes(state),
    leafIndex: state.leafIndex()?.toString() ?? null,
    ...(pendingUnknown ? { pendingUnknown: true } : {}),
    ...(pendingUnknown && awaitingSignature ? { awaitingSignature: true } : {}),
    ...(pendingTx ? { pendingTx } : {}),
    ...(stale ? { stale: true } : {}),
    ...(shelved && shelved.length > 0 ? { shelved } : {}),
    updatedAt: Date.now(),
  };
}

// ============================================================================
// Loading stored state
// ============================================================================

/** Shown on an asset row whose saved state is from a pre-v1 build. */
export const UNSUPPORTED_STATE_MESSAGE =
  "Saved state from an older version. It can't be read; recover it from your key and the chain.";
/** Shown on an asset row whose saved state can't be read. */
export const UNREADABLE_STATE_MESSAGE =
  'Saved state could not be read. Recover it from your key and the chain.';
/** Shown on an asset row registered on chain without a saved state on this device. */
export const MISSING_STATE_MESSAGE =
  'No saved state for this asset on this device. Recover it from your key and the chain.';

export interface StoredStateInfo {
  status: AccountStateStatus;
  /** Only when the state decoded. */
  balance?: bigint;
  /** `nullifier()`, only when the state decoded. Public: the chain records it when spent. */
  nullifier?: string;
  /** `commitment()`, only when the state decoded. */
  commitment?: string;
  /** `pendingCommitment()`, only when the state decoded and holds a pending update. */
  pendingCommitment?: string;
  /** Only when the state decoded and its leaf index is set. */
  leafIndex?: bigint;
  /** The decode error, for `unsupported` and `unreadable`. */
  error?: unknown;
}

/**
 * Decodes a stored record far enough to show it: its status and, when it decodes, its balance.
 * Never throws, and never reports a balance for a state it couldn't decode.
 */
export function readStoredState(
  record: AccountAssetStateRecord | null,
): StoredStateInfo {
  if (!record) return { status: 'missing' };
  let state: AccountAssetState;
  try {
    state = restoreAccountAssetState(record.stateBytes);
  } catch (error) {
    return {
      status:
        isDartError(error) && error.code === 'UnsupportedStateVersion'
          ? 'unsupported'
          : 'unreadable',
      error,
    };
  }
  try {
    const pendingCommitment = state.pendingCommitment();
    return {
      // A pending update without the flag can't be spent either (`assertSpendable`).
      status: record.stale
        ? 'stale'
        : record.pendingUnknown || state.hasPendingState()
          ? 'pendingUnknown'
          : 'ok',
      balance: state.balance(),
      leafIndex: state.leafIndex(),
      nullifier: state.nullifier(),
      commitment: state.commitment(),
      ...(pendingCommitment ? { pendingCommitment } : {}),
    };
  } finally {
    state.free();
  }
}

/**
 * True when this device holds no usable state for the asset, so a registration may be tried
 * again: no record at all (e.g. the tab closed during a registration), or a registration whose
 * outcome was unknown (flagged, no leaf index yet). Any other record is never overwritten by a
 * registration. If the chain already has the registration, the service sends nothing and
 * saves the state rebuilt from the keys for the state check to find its leaf
 * (`AlreadyRegisteredOnChainError`).
 */
export function canRegisterAgain(
  record: Pick<AccountAssetStateRecord, 'pendingUnknown' | 'leafIndex'> | null,
): boolean {
  return !record || (!!record.pendingUnknown && record.leafIndex === null);
}

/** The row message for a state status, or undefined for `ok`. */
export function accountStateMessage(
  status: AccountStateStatus | undefined,
): string | undefined {
  switch (status) {
    case 'unsupported':
      return UNSUPPORTED_STATE_MESSAGE;
    case 'unreadable':
      return UNREADABLE_STATE_MESSAGE;
    case 'pendingUnknown':
      return OUTCOME_PENDING_MESSAGE;
    case 'stale':
      return STALE_STATE_MESSAGE;
    case 'missing':
      return MISSING_STATE_MESSAGE;
    default:
      return undefined;
  }
}
