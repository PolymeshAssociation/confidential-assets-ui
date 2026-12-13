/**
 * What the Activity section shows (the decrypted rows, the state, the error), as a small store
 * that follows the worker directly, not through a React effect.
 *
 * Rules:
 * - A lock (or another key unlocked) clears the rows at once, also while a load is running: a
 *   load that then fails shows its error with no rows under it. A failure with the account still
 *   unlocked keeps the rows shown before.
 * - A load's rows are shown only if its account was still the unlocked one when the operation's
 *   last step returned (`held`, read inside the operation). A one-operation unlock locks after
 *   that point, so its own result is shown (not kept: `activityCache` refuses it); a Lock pressed
 *   before it is not.
 * - A lock after the keyed operation returned (`ended`), for example while asset details load,
 *   is never the load's own: its rows are not shown.
 * - A load that a key or network change has overtaken (`reset`) shows nothing.
 */

import type { UnlockSource } from './activityCache';

export type ActivityState =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'error'
  | 'mismatch'
  | 'not-registered'
  | 'registration-too-far';

export interface ActivityScreenState<T> {
  walk: T | null;
  state: ActivityState;
  error: string | null;
}

/** How a load ended. */
export type LoadEnd<T> =
  /** `held`: the account was still unlocked when the operation's last step returned. */
  | { kind: 'walk'; walk: T; held: boolean }
  /** A state with no rows of its own (not registered, mismatch, too far). */
  | {
      kind: 'state';
      state: Exclude<ActivityState, 'ready' | 'loading' | 'error'>;
    }
  | { kind: 'error'; error: string }
  /** The password prompt was cancelled. */
  | { kind: 'cancelled' };

export interface ActivityScreen<T> {
  getSnapshot(): ActivityScreenState<T>;
  subscribe(listener: () => void): () => void;
  /** Another key, network or asset: shows `cached` (or nothing) and overtakes a running load. */
  reset(account: string | null, cached: T | undefined): void;
  /** Starts a load. `null` while one is running; else the token `end` takes. */
  begin(): number | null;
  end(token: number, outcome: LoadEnd<T>): void;
  /** The load's keyed operation returned (or threw): from now on any lock is not its own. */
  ended(token: number): void;
  /** For the operation's last step: whether `account` is still the unlocked one. */
  held(account: string): boolean;
}

export function createActivityScreen<T>(
  source: UnlockSource,
): ActivityScreen<T> {
  let snapshot: ActivityScreenState<T> = {
    walk: null,
    state: 'idle',
    error: null,
  };
  let account: string | null = null;
  /** Token of the running load, if any. */
  let running: number | null = null;
  let nextToken = 1;
  /** The running load's keyed operation returned. */
  let operationEnded = false;
  /** A lock came after the running load's keyed operation returned. */
  let lockedAfterOperation = false;
  const listeners = new Set<() => void>();
  let detach: (() => void) | null = null;

  const set = (next: Partial<ActivityScreenState<T>>) => {
    snapshot = { ...snapshot, ...next };
    for (const listener of listeners) listener();
  };

  const onWorker = () => {
    if (account !== null && source.unlockedAccount() === account) return;
    if (running !== null && operationEnded) lockedAfterOperation = true;
    if (snapshot.walk === null) return;
    // Locked, or another key: the rows go now, also during a load.
    set({ walk: null, state: running !== null ? 'loading' : 'idle' });
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      // Follows the worker while anything is shown (React subscribes on mount).
      detach ??= source.subscribe(onWorker);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          detach?.();
          detach = null;
        }
      };
    },
    reset(nextAccount, cached) {
      account = nextAccount;
      running = null;
      set({
        walk: cached ?? null,
        state: cached ? 'ready' : 'idle',
        error: null,
      });
    },
    begin() {
      if (running !== null) return null;
      running = nextToken++;
      operationEnded = false;
      lockedAfterOperation = false;
      set({ state: 'loading', error: null });
      return running;
    },
    end(token, outcome) {
      if (token !== running) return;
      running = null;
      switch (outcome.kind) {
        case 'walk':
          if (outcome.held && !lockedAfterOperation)
            set({ walk: outcome.walk, state: 'ready' });
          // Locked before its last step, or after its operation: nothing decrypted is shown.
          else set({ walk: null, state: 'idle' });
          return;
        // The rows shown stay only while the account is unlocked: a lock already cleared them.
        case 'state':
          set({ state: outcome.state });
          return;
        case 'error':
          set({ state: 'error', error: outcome.error });
          return;
        case 'cancelled':
          set({ state: snapshot.walk ? 'ready' : 'idle' });
          return;
      }
    },
    ended(token) {
      if (token === running) operationEnded = true;
    },
    held: (forAccount) => source.unlockedAccount() === forAccount,
  };
}
