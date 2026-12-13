/**
 * One action at a time per account state.
 *
 * Every action that spends an account's state for an asset (mint, the eight leg proofs) and the
 * registration that creates it run under a lock on `(accountPublicKey, assetId)`. A second
 * action on the same pair is refused with `StateInUseError` instead of waiting.
 *
 * Why: an action reads the stored state, awaits chain reads, builds a proof and only then
 * persists its pending state. Two actions started within that gap both build from the same
 * state; when one lands and the other is refused, the refused one discards its pending state and
 * saves the state from before the first one, one transition behind the chain.
 *
 * The lock is taken synchronously, before the first `await`, so the caller must read the record
 * it passes in the same synchronous step (no `await` between reading the record and calling the
 * service). It covers one page: two browser tabs spending the same state are not covered.
 */

/** Thrown when another action already holds the account state of this asset. */
export class StateInUseError extends Error {
  constructor() {
    super(
      'Another action is already using this account state for this asset. Wait for it to finish, then try again.',
    );
    this.name = 'StateInUseError';
  }
}

let held: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

/** The lock key of an account state. */
export function stateLockKey(
  accountPublicKey: string,
  assetId: string | number | bigint,
): string {
  return `${accountPublicKey.toLowerCase()}:${assetId.toString()}`;
}

function setHeld(next: ReadonlySet<string>) {
  held = next;
  for (const listener of listeners) listener();
}

/** True while an action holds the account state of this asset. */
export function isStateLocked(
  accountPublicKey: string,
  assetId: string | number | bigint,
): boolean {
  return held.has(stateLockKey(accountPublicKey, assetId));
}

/**
 * Runs `action` holding the lock on `(accountPublicKey, assetId)`, and releases it when the
 * action settles, whatever the outcome.
 * @throws StateInUseError (synchronously checked, returned as a rejection) if the lock is held
 */
export async function withStateLock<T>(
  accountPublicKey: string,
  assetId: string | number | bigint,
  action: () => Promise<T>,
): Promise<T> {
  const key = stateLockKey(accountPublicKey, assetId);
  if (held.has(key)) throw new StateInUseError();
  setHeld(new Set(held).add(key));
  try {
    return await action();
  } finally {
    const next = new Set(held);
    next.delete(key);
    setHeld(next);
  }
}

/**
 * Runs `action` holding the locks on every `(accountPublicKey, assetId)` of `states` (an
 * instant settlement spends several states in one transaction), and releases them all when the
 * action settles. All or none: if one is held, none is taken. Checked synchronously.
 * @throws StateInUseError (returned as a rejection) if any of the locks is held
 */
export async function withStateLocks<T>(
  states: readonly {
    accountPublicKey: string;
    assetId: string | number | bigint;
  }[],
  action: () => Promise<T>,
): Promise<T> {
  const keys = new Set(
    states.map((s) => stateLockKey(s.accountPublicKey, s.assetId)),
  );
  for (const key of keys) {
    if (held.has(key)) throw new StateInUseError();
  }
  const taken = new Set(held);
  for (const key of keys) taken.add(key);
  setHeld(taken);
  try {
    return await action();
  } finally {
    const next = new Set(held);
    for (const key of keys) next.delete(key);
    setHeld(next);
  }
}

/** For `useSyncExternalStore`: subscribes to lock changes. */
export function subscribeStateLocks(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** For `useSyncExternalStore`: the held lock keys (a new set on every change). */
export function heldStateLocks(): ReadonlySet<string> {
  return held;
}
