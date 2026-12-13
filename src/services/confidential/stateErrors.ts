/**
 * Errors that refuse a proof before it is built, and their user copy.
 *
 * They live here, not in `helpers.ts` or `stateHealth.ts`, because both use them and
 * `stateHealth.ts` imports `helpers.ts`. Both files re-export them.
 */

/**
 * User copy for a state whose last transaction's outcome isn't known yet. The state is checked
 * against the chain automatically (`resolveAccountStates`).
 */
export const OUTCOME_PENDING_MESSAGE =
  "Outcome unknown. The last transaction for this asset may have landed, so its saved state is kept and can't be spent yet. It is being checked against the chain.";

/** Thrown by `assertSpendable` for a state with an unresolved pending update. */
export class StateNotSpendableError extends Error {
  constructor() {
    super(OUTCOME_PENDING_MESSAGE);
    this.name = 'StateNotSpendableError';
  }
}

/** Message of `StateStaleError`, and the row copy for a `stale` state. */
export const STALE_STATE_MESSAGE =
  "Resync needed. The chain shows this state was already spent by a transaction this device doesn't hold (another device, or a restored backup). Proofs are blocked so nothing is built from an old balance. Recover brings this device up to date.";

/**
 * Thrown before a proof is built from a state the finalized chain shows as spent
 * (`assertStateCurrent`, or `assertSpendable` for a record flagged `stale`).
 */
export class StateStaleError extends Error {
  constructor() {
    super(STALE_STATE_MESSAGE);
    this.name = 'StateStaleError';
  }
}
