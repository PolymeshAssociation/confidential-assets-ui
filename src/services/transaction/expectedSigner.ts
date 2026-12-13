import { sameAccount } from '@/utils/sameAccount';

/**
 * Thrown before any signature when the signing account is not the one the action was prepared
 * for: the account selected when it started, whose identity (registrations, mint) or address (an
 * instant settlement's proofs) its proofs were built for.
 */
export class SignerChangedError extends Error {
  readonly expected: string;
  readonly actual: string;
  constructor(expected: string, actual: string) {
    super(
      `The signing account changed after this started. It was prepared for ${expected}, and is never signed as another account. Nothing was sent; select that account again, or start again.`,
    );
    this.name = 'SignerChangedError';
    this.expected = expected;
    this.actual = actual;
  }
}

/**
 * Refuses to sign with `signer` when the transaction was prepared for `expected`: an
 * `executeInstantSettlement` bundle (the chain verifies every proof against the signing account
 * and refuses it, fee paid, for any other), or any flow bound with `bindToSigner` (proofs built
 * for the identity of the account selected at its start). Thrown before the wallet is asked, so
 * it is a "never sent" error for the services (`outcomeFromError`): nothing was paid.
 */
export function assertExpectedSigner(
  expected: string | undefined,
  signer: string,
): void {
  if (expected === undefined) return;
  if (!sameAccount(expected, signer)) {
    throw new SignerChangedError(expected, signer);
  }
}

/**
 * `submit` bound to `signer`, the account selected when a flow starts: each call passes it as
 * `expectedSigner` (unless the call names its own), so a later switch of the wallet's account
 * gives `SignerChangedError` instead of a transaction signed as the new account. Without a
 * signer (none selected at the start), `submit` itself: it then refuses for want of an account.
 */
export function bindToSigner<P extends { expectedSigner?: string }, R>(
  submit: (params: P) => Promise<R>,
  signer: string | undefined,
): (params: P) => Promise<R> {
  if (signer === undefined) return submit;
  return (params) =>
    submit({ ...params, expectedSigner: params.expectedSigner ?? signer });
}
