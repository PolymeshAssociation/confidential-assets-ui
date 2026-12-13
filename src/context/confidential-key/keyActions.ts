/**
 * The lifecycle of actions that need the confidential keys, without React: when to ask for
 * the password, when to lock, and the keep-unlocked window. `ConfidentialKeyProvider` wires it
 * to the password modal and the app's DART worker client.
 *
 * Rules:
 * - An action counts as running only once its keys are unlocked, and it counts for that
 *   unlock's session only. An action waiting at the password prompt holds no keys, so an
 *   abandoned prompt never keeps other keys unlocked. An action that outlives its session (the
 *   window ran out, Lock, a key switch) neither blocks a later session's lock nor locks or arms
 *   anything when it ends: the session it would act on is gone.
 * - At most one password prompt is pending. A new one cancels the one before
 *   (`PasswordEntryCancelledError`), so no action waits for ever on a prompt nobody can answer.
 * - Without keep-unlocked, the last running action locks the keys when it ends.
 * - With keep-unlocked, the window (`keepUnlockedMs`) starts at the unlock and starts again
 *   when an action starts and when the last one ends. When it runs out the keys are locked as
 *   soon as no keyed worker call is in flight, even if an action is still waiting for a wallet
 *   signature: its proof is built by then.
 */

import type { DartApi } from '@/services/confidential/dartApi';
import type { DartWorkerClient } from '@/services/confidential/dartWorkerClient';
import { PasswordEntryCancelledError } from '@/utils/error';
import { startLockTimer } from './keepUnlockedTimer';

/** What the user chose at the password prompt. */
export interface UnlockChoice {
  keepUnlocked: boolean;
}

/** A single pending password prompt. */
export interface UnlockPrompt {
  /** Opens a prompt; a prompt already pending is cancelled. */
  request(): Promise<UnlockChoice>;
  /** Answers the pending prompt. False when none is pending. */
  resolve(choice: UnlockChoice): boolean;
  /** Cancels the pending prompt, if any, with `reason`. */
  cancel(reason?: unknown): void;
  isPending(): boolean;
}

export function createUnlockPrompt(): UnlockPrompt {
  let pending: {
    resolve: (choice: UnlockChoice) => void;
    reject: (reason: unknown) => void;
  } | null = null;
  const take = () => {
    const p = pending;
    pending = null;
    return p;
  };
  return {
    request() {
      take()?.reject(new PasswordEntryCancelledError());
      return new Promise<UnlockChoice>((resolve, reject) => {
        pending = { resolve, reject };
      });
    },
    resolve(choice) {
      const p = take();
      p?.resolve(choice);
      return p !== null;
    },
    cancel(reason = new PasswordEntryCancelledError()) {
      take()?.reject(reason);
    },
    isPending: () => pending !== null,
  };
}

/** The keep-unlocked choice in force, as `run` reads it (`KeyActionsDeps.keepUnlocked`). */
export interface KeepChoice {
  get(): boolean;
  set(keep: boolean): void;
}

/**
 * Opens `keyFile` in the worker with `password` and checks it belongs to `publicKey` (a file of
 * another account locks again and rejects). A wrong password rejects with the worker's error.
 *
 * With `keep`, the choice is recorded in `keepChoice` before the worker unlocks: the unlock
 * notifies listeners at once, and an action a page starts then (the automatic transfer scan)
 * must find the choice in force, or it locks the keys when it ends. A failed unlock puts the
 * choice back as it was.
 */
export async function openKeyFile({
  worker,
  keyFile,
  publicKey,
  password,
  keep = false,
  keepChoice,
}: {
  worker: Pick<DartWorkerClient, 'unlock' | 'lock'>;
  keyFile: string;
  publicKey: string;
  password: string;
  keep?: boolean;
  keepChoice?: KeepChoice;
}): Promise<void> {
  const before = keepChoice?.get();
  if (keep) keepChoice?.set(true);
  try {
    const keys = await worker.unlock({ keyFile, password });
    if (keys.accountPublicKey !== publicKey) {
      await worker.lock();
      throw new Error('This key file does not belong to the selected key.');
    }
  } catch (err) {
    if (keep && before !== undefined) keepChoice?.set(before);
    throw err;
  }
}

/**
 * An `unlock` for a caller that already holds the password: opens `keyFile` in the worker with
 * it, with no prompt (`openKeyFile`). A prompt still pending is cancelled first, so that only
 * one unlock is ever in progress.
 */
export function unlockWithPassword({
  worker,
  prompt,
  keyFile,
  publicKey,
  password,
  keepUnlocked = false,
  keepChoice,
}: {
  worker: Pick<DartWorkerClient, 'unlock' | 'lock'>;
  prompt?: Pick<UnlockPrompt, 'cancel'>;
  keyFile: string;
  publicKey: string;
  password: string;
  keepUnlocked?: boolean;
  /** Where the keep choice is recorded before the unlock (see `openKeyFile`). */
  keepChoice?: KeepChoice;
}): () => Promise<UnlockChoice> {
  return async () => {
    prompt?.cancel();
    await openKeyFile({
      worker,
      keyFile,
      publicKey,
      password,
      keep: keepUnlocked,
      keepChoice,
    });
    return { keepUnlocked };
  };
}

export interface KeyActionsDeps {
  worker: Pick<
    DartWorkerClient,
    'unlockedAccount' | 'session' | 'api' | 'lock' | 'keyedCallInFlight'
  >;
  keepUnlockedMs: number;
  /** The keep-unlocked choice in force now (for keys unlocked earlier). */
  keepUnlocked(): boolean;
  /** Called when the window runs out and the keys are locked. */
  onWindowEnd(): void;
}

export interface RunArgs<T> {
  /** The account public key whose keys the operation needs. */
  account: string;
  /** Asks for the password (the worker doesn't hold the keys). */
  unlock: () => Promise<UnlockChoice>;
  operation: (dart: DartApi) => Promise<T>;
}

export interface KeyActions {
  /**
   * Runs `operation` with the keys of `account`, asking `unlock` for them first if the worker
   * doesn't hold them.
   */
  run<T>(args: RunArgs<T>): Promise<T>;
  /**
   * Unlocks with `unlock` (replacing the keys held) and starts the keep-unlocked window, with
   * no operation: a page opened next finds the keys unlocked.
   */
  unlockAndKeep(unlock: () => Promise<UnlockChoice>): Promise<void>;
  /** Starts (or restarts) the keep-unlocked window. */
  armWindow(): void;
  /** Stops the keep-unlocked window without locking. */
  clearWindow(): void;
  /** How many actions hold the keys of the current session. */
  running(): number;
}

export function createKeyActions(deps: KeyActionsDeps): KeyActions {
  const { worker } = deps;
  /** Running actions, by the session they unlocked. A lock leaves its entry stale. */
  const running = new Map<number, number>();
  let cancelWindow: (() => void) | null = null;

  const clearWindow = () => {
    cancelWindow?.();
    cancelWindow = null;
  };

  const armWindow = () => {
    clearWindow();
    cancelWindow = startLockTimer({
      delayMs: deps.keepUnlockedMs,
      keyedCallInFlight: worker.keyedCallInFlight,
      lock: () => {
        cancelWindow = null;
        deps.onWindowEnd();
        void worker.lock();
      },
    });
  };

  async function run<T>({
    account,
    unlock,
    operation,
  }: RunArgs<T>): Promise<T> {
    let keep = deps.keepUnlocked();
    if (worker.unlockedAccount() !== account) {
      // Not counted while the prompt is open: no keys are held yet.
      // A cancelled, closed or unanswered prompt rejects here: the keys held before keep
      // their window, which locks them on time.
      keep = (await unlock()).keepUnlocked;
      // The unlock replaced the keys held before: their window ends with them, so that its
      // timer can't lock these keys mid-operation.
      if (!keep) clearWindow();
    }
    const session = worker.session();
    // A new window for this action, so that it is not locked between its keyed calls.
    if (keep) armWindow();
    if (session !== null) running.set(session, (running.get(session) ?? 0) + 1);
    try {
      // The API is bound to this unlock: after a lock or a switch its keyed calls fail
      // with Locked instead of using other keys.
      return await operation(worker.api());
    } finally {
      if (session !== null) {
        const left = (running.get(session) ?? 1) - 1;
        if (left > 0) running.set(session, left);
        else running.delete(session);
        // Only the session this action unlocked is its to lock or keep: after a lock, or
        // during another prompt's unlock, it does nothing.
        if (left === 0 && worker.session() === session) {
          if (keep) armWindow();
          else await worker.lock();
        }
      }
      // Entries of sessions that are gone can't be finished by anyone else: drop them.
      for (const s of running.keys()) {
        if (s !== worker.session()) running.delete(s);
      }
    }
  }

  async function unlockAndKeep(
    unlock: () => Promise<UnlockChoice>,
  ): Promise<void> {
    await unlock();
    // The keys held before are gone with their window: this unlock's starts now.
    armWindow();
  }

  return {
    run,
    unlockAndKeep,
    armWindow,
    clearWindow,
    running: () => {
      const session = worker.session();
      return session === null ? 0 : (running.get(session) ?? 0);
    },
  };
}
