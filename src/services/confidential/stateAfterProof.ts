/**
 * The page's side of a state proof built in the worker: the worker gets the state's bytes and
 * returns the bytes of the same state with the proof's pending update.
 */

import { AccountAssetState } from '@polymesh/dart-wasm';

/**
 * Decodes the state the worker returned after a proof over `sent`, checks that it is `sent`
 * with a pending update, then frees `sent` and returns the new state. On a mismatch it throws
 * and leaves `sent` as it was (the caller still frees it).
 */
export function stateAfterProof(
  sent: AccountAssetState,
  stateBytes: Uint8Array,
): AccountAssetState {
  const after = AccountAssetState.fromBytes(stateBytes);
  if (!after.hasPendingState() || after.commitment() !== sent.commitment()) {
    after.free();
    throw new Error(
      'The proof worker returned a state that does not match the one sent.',
    );
  }
  sent.free();
  return after;
}
