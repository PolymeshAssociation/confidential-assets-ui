import { isNamedCodeError } from '@/workers/dartProtocol';
import type { DartErrorCode, DartWasmError } from '@polymesh/dart-wasm';

/**
 * Extract a human-readable message from any thrown value.
 *
 * JavaScript allows throwing anything — `Error` instances, plain strings,
 * or arbitrary objects. WASM bindings (wasm-bindgen externref table) commonly
 * throw plain strings, so `err instanceof Error` is false and a naive fallback
 * of `'Unknown error'` loses the real message.
 *
 * `fallback` is the text for a value that carries no message (not a library error, nor an
 * `Error`, a string or an object with a non-empty text `message`). Without it, such a value
 * reads as its string form, or `'Unknown error'`.
 */
export function getErrorMessage(err: unknown, fallback?: string): string {
  if (isDartError(err)) return dartErrorMessage(err);
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err.length > 0) return err;
  if (err !== null && typeof err === 'object' && 'message' in err) {
    const m = (err as { message: unknown }).message;
    if (typeof m === 'string' && m.length > 0) return m;
  }
  if (fallback !== undefined) return fallback;
  const str = String(err);
  return str !== '[object Object]' ? str : 'Unknown error';
}

/**
 * The raw message of any thrown value: `e.message` for an `Error`, else `String(e)`. For error
 * constructors and logs; user-facing text goes through `getErrorMessage`, which maps library
 * error codes to copy.
 */
export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Thrown when the user cancels the unlock (password) prompt.
 * A deliberate cancel is not a failure, so callers close their progress
 * notification quietly instead of reporting an error.
 */
export class PasswordEntryCancelledError extends Error {
  constructor() {
    super('Password entry cancelled');
    this.name = 'PasswordEntryCancelledError';
  }
}

export function isPasswordEntryCancelled(err: unknown): boolean {
  return err instanceof PasswordEntryCancelledError;
}

/**
 * True for an error raised by the dart-wasm library: an object named
 * `DartWasmError` with a string `code`. Checked by shape, not `instanceof`,
 * because the class is not exported as a runtime value.
 */
export function isDartError(e: unknown): e is DartWasmError {
  return isNamedCodeError(e, 'DartWasmError');
}

const DART_ERROR_MESSAGES: Record<DartErrorCode, string> = {
  InvalidInput:
    'One of the values entered is not valid. Check it and try again.',
  DecodeFailed:
    'The data could not be read. It may be corrupted or the wrong type.',
  TrailingBytes:
    'The data has extra bytes after the value. It may be padded or the wrong type.',
  UnsupportedStateVersion:
    "This saved account state is from an older, unsupported version. It can't be read; recover it from your key and the chain.",
  DecryptFailed:
    'Could not decrypt this with your keys. It may be meant for another account.',
  AssetMismatch:
    'The settlement leg is for a different asset than this account state.',
  AmountMismatch: 'The settlement leg has a different amount than expected.',
  NotMediator: 'Your keys are not a mediator of this leg.',
  NoPendingState: 'There is no pending update to commit.',
  CommitmentMismatch:
    'The update does not match the on-chain commitment. Resync the account state.',
  ProofFailed:
    'Could not generate the proof. Check that the balance covers the amount and try again.',
  UnknownTransitionKind:
    'The chain reported an account update this app does not recognise.',
  Chain:
    'The chain request failed, or its outcome is unknown. Check the network and try again.',
  TransactionRefused: 'The chain refused the transaction.',
  InvalidPassword: 'Wrong password, or the key file has been modified.',
  UnsupportedFormat: 'This key file format is not supported.',
  KeyMismatch: 'The public keys do not match the secret keys.',
  Internal: 'An internal error occurred. Please try again.',
};

const CHAIN_ERROR_MESSAGES: Record<string, string> = {
  NullifierAlreadyUsed:
    'Your account state is out of date. Resync it from the chain and try again.',
  CurveTreeRootNotFound: 'The proof path has expired. Please retry.',
  SettlementAlreadyExecuted: 'This settlement has already been executed.',
  AlreadyFinalized: 'This settlement has already been finalized.',
  InvalidAffirmationStatusTransition:
    'This affirmation cannot be changed from its current status.',
  MissingRequiredClaim: 'A required claim is missing for this account.',
  NotLastPendingAffirmation:
    'This is not the last affirmation the transfer is waiting for.',
  InvalidProof: 'The chain rejected the proof as invalid.',
  BatchedSettlementInvalidLegRefs:
    'The instant settlement did not hold every affirmation its legs need.',
  SettlementAlreadyExists: 'A settlement with this reference already exists.',
  AssetIsFrozen: 'The asset is frozen.',
  AssetFrozenByRoot:
    'The network (Root) froze this asset, and only Root can change that.',
  NotAssetOwner: "The signing account's identity does not own this asset.",
  NoAuditorsOrMediators: 'An asset needs at least one auditor or mediator.',
  EncryptionKeyNotShared:
    "A mediator's encryption key is neither its account's own key nor a key shared with it.",
  AssetMissing: 'The chain has no asset with this ID.',
};

/**
 * User-facing copy for a chain dispatch error name, with or without the
 * `ConfidentialAssets.` prefix. `undefined` if the name is not known.
 */
export function chainErrorMessage(dispatchError: string): string | undefined {
  const name = dispatchError.replace(/^ConfidentialAssets\./, '');
  return Object.prototype.hasOwnProperty.call(CHAIN_ERROR_MESSAGES, name)
    ? CHAIN_ERROR_MESSAGES[name]
    : undefined;
}

/** One short user-facing sentence for a DartWasmError, keyed on its `code`. */
export function dartErrorMessage(e: DartWasmError): string {
  if (e.code === 'TransactionRefused' && e.dispatchError) {
    const mapped = chainErrorMessage(e.dispatchError);
    if (mapped) return mapped;
  }
  return Object.prototype.hasOwnProperty.call(DART_ERROR_MESSAGES, e.code)
    ? DART_ERROR_MESSAGES[e.code]
    : e.message;
}
