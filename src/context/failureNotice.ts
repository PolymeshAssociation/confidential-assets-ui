/**
 * The notice of a failed operation, decided by error class (never by message text). The
 * providers' operations share the classes every operation can meet (a changed signer, an
 * unknown outcome, a state not available yet); each passes its own title and its own classes.
 */

import {
  StateNotSpendableError,
  StateStaleError,
} from '@/services/confidential/stateErrors';
import { StateInUseError } from '@/services/confidential/stateLock';
import { SignerChangedError } from '@/services/transaction/expectedSigner';
import { TransactionOutcomeUnknownError } from '@/services/transaction/outcome';
import { getErrorMessage } from '@/utils/error';

/** A failure notice. Without `autoClose` it stays until closed. */
export interface FailureNotice {
  title: string;
  message: string;
  color: string;
  autoClose?: number;
}

type ErrorClass = abstract new (...args: never[]) => Error;

/** The classes shown as "Not available yet" unless an operation names its own. */
const STATE_NOT_YET: readonly ErrorClass[] = [
  StateNotSpendableError,
  StateStaleError,
  StateInUseError,
];

export interface FailureNoticeOptions {
  /** The title of a failure no other rule covers (red). */
  failureTitle: string;
  /**
   * The title of `TransactionOutcomeUnknownError` (yellow). Default `Outcome unknown`; `null`:
   * no own notice, it is a failure like any other.
   */
  unknownTitle?: string | null;
  /** Classes shown as "Not available yet" (yellow). Default: not spendable, stale, in use. */
  notYet?: readonly ErrorClass[];
  /** The operation's own classes, checked first. */
  extra?: (err: unknown) => FailureNotice | undefined;
}

/**
 * The notice for `err`: the operation's own classes (`extra`), then a changed signer ("Nothing
 * sent"), an unknown outcome, a state not available yet, and otherwise `failureTitle` in red
 * with the error's message.
 */
export function failureNotice(
  err: unknown,
  opts: FailureNoticeOptions,
): FailureNotice {
  const own = opts.extra?.(err);
  if (own) return own;
  if (err instanceof SignerChangedError) {
    return { title: 'Nothing sent', message: err.message, color: 'yellow' };
  }
  const unknownTitle =
    opts.unknownTitle === undefined ? 'Outcome unknown' : opts.unknownTitle;
  if (unknownTitle !== null && err instanceof TransactionOutcomeUnknownError) {
    return {
      title: unknownTitle,
      message: getErrorMessage(err),
      color: 'yellow',
    };
  }
  if ((opts.notYet ?? STATE_NOT_YET).some((cls) => err instanceof cls)) {
    return {
      title: 'Not available yet',
      message: getErrorMessage(err),
      color: 'yellow',
    };
  }
  return {
    title: opts.failureTitle,
    message: getErrorMessage(err),
    color: 'red',
  };
}
