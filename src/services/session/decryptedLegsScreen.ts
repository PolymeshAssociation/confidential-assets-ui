/**
 * The decrypted legs a transfer's details show, as a small store that follows the worker.
 * Plain logic behind `useDecryptedLegs`; no React, no storage.
 *
 * Rules (those of `activityScreen`, for a view that shows legs as they are decrypted):
 * - A lock (or another key unlocked) clears the decrypted legs at once, also while a read runs.
 *   `lockedOut` then tells the view to offer a new read.
 * - Another key selected, or none (`reset`), clears them and drops the reads still running.
 * - Whether the keys were held is always observed on the worker, never inferred from how a read
 *   ended. A read records it at each step of its keyed operation (`step`, called inside the
 *   operation, also when it fails), so the last step's state comes before a one-operation
 *   unlock's own lock.
 * - A read shows its legs as they come while its account is unlocked. When it ends, its legs
 *   are shown only if the keys were held at its last step and no lock came after its keyed
 *   operation returned (`ended`). A one-operation unlock locks after the last step and before
 *   the operation returns, so its own legs are shown; a lock before the last step, a crash, or
 *   any lock after the operation returned (while asset details load) shows nothing.
 * - A read of one leg keeps the legs shown when it started, as `finalizedLegsReader` does: its
 *   one-operation lock does not take the other legs away, whether its leg is read or not.
 * - A lock followed by an unlock while a read runs is not the read's own (its own lock is never
 *   followed by an unlock inside it): what the read held from before that lock (the legs shown
 *   at its start, legs decrypted before the lock) is dropped. Only legs decrypted after the
 *   unlock can show.
 * - A read that a lock left with nothing on screen offers a new read (`lockedOut`).
 */

import type { UnlockSource } from './activityCache';

export interface DecryptedLegsState<T> {
  legs: ReadonlyMap<number, T>;
  /** A lock or another key unlocked cleared the decrypted legs. */
  lockedOut: boolean;
}

export interface DecryptedLegsScreen<T> {
  getSnapshot(): DecryptedLegsState<T>;
  subscribe(listener: () => void): () => void;
  /** Another key (or none) selected, or another transfer: clears and drops running reads. */
  reset(account: string | null): void;
  /** Starts a read of every leg (clears what is shown) or of one leg (keeps the others). */
  begin(kind: 'all' | 'one'): number;
  /**
   * A step of the read's keyed operation, called inside it (also when it fails): records
   * whether its account is unlocked now. `legId`: the leg this step decrypted, if any.
   */
  step(token: number, legId?: number): void;
  /** The read's keyed operation returned (or threw): from now on any lock is not its own. */
  ended(token: number): void;
  /** One decrypted leg of the read. */
  show(token: number, legId: number, leg: T): void;
  /** The read ended (also on failure or cancel). */
  end(token: number): void;
}

interface Read<T> {
  kind: 'all' | 'one';
  /** Unlocked at the last step; undefined before any step. */
  held: boolean | undefined;
  /** A lock cleared the screen while the read ran. */
  lost: boolean;
  /** A lock during the read has not yet been followed by an unlock. */
  down: boolean;
  /** Its keyed operation returned: a lock now is not its own. */
  operationEnded: boolean;
  /** Bumped when an unlock follows a lock during the read: earlier decryptions are dropped. */
  epoch: number;
  /** The epoch of each leg's step. */
  stepEpoch: Map<number, number>;
  /** The legs this read decrypted (in the current epoch). */
  legs: Map<number, T>;
  /** The legs shown when it started (none once a foreign lock and unlock passed). */
  atStart: ReadonlyMap<number, T>;
}

export function createDecryptedLegsScreen<T>(
  source: UnlockSource,
): DecryptedLegsScreen<T> {
  let snapshot: DecryptedLegsState<T> = { legs: new Map(), lockedOut: false };
  let account: string | null = null;
  const reads = new Map<number, Read<T>>();
  let nextToken = 1;
  const listeners = new Set<() => void>();
  let detach: (() => void) | null = null;

  const set = (next: Partial<DecryptedLegsState<T>>) => {
    snapshot = { ...snapshot, ...next };
    for (const listener of listeners) listener();
  };
  const held = () => account !== null && source.unlockedAccount() === account;

  const onWorker = () => {
    if (held()) {
      // Unlocked again after a lock in the read: that lock was not the read's own.
      for (const read of reads.values()) {
        if (!read.down) continue;
        read.down = false;
        read.epoch++;
        read.legs.clear();
        read.atStart = new Map();
      }
      return;
    }
    for (const read of reads.values()) {
      read.lost = true;
      read.down = true;
      // After its operation returned, a lock is not the read's own one-operation lock.
      if (read.operationEnded) read.held = false;
    }
    // Locked, or another key: the decrypted legs go now, also during a read.
    if (snapshot.legs.size > 0) set({ legs: new Map(), lockedOut: true });
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      detach ??= source.subscribe(onWorker);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          detach?.();
          detach = null;
        }
      };
    },
    reset(nextAccount) {
      account = nextAccount;
      reads.clear();
      set({ legs: new Map(), lockedOut: false });
    },
    begin(kind) {
      const token = nextToken++;
      reads.set(token, {
        kind,
        held: undefined,
        lost: false,
        down: false,
        operationEnded: false,
        epoch: 0,
        stepEpoch: new Map(),
        legs: new Map(),
        atStart: snapshot.legs,
      });
      if (kind === 'all') set({ legs: new Map(), lockedOut: false });
      return token;
    },
    step(token, legId) {
      const read = reads.get(token);
      if (!read || read.operationEnded) return;
      read.held = held();
      if (legId !== undefined) read.stepEpoch.set(legId, read.epoch);
    },
    ended(token) {
      const read = reads.get(token);
      if (read) read.operationEnded = true;
    },
    show(token, legId, leg) {
      const read = reads.get(token);
      if (!read) return;
      // Decrypted before a lock that an unlock then followed: not shown.
      if (read.stepEpoch.get(legId) !== read.epoch) return;
      read.legs.set(legId, leg);
      if (held()) {
        set({ legs: new Map(snapshot.legs).set(legId, leg), lockedOut: false });
      }
    },
    end(token) {
      const read = reads.get(token);
      if (!read) return;
      reads.delete(token);
      // Locked before its last step, or after its operation: nothing it decrypted is shown (the
      // lock already cleared it). Offer a new read if that left nothing on screen.
      if (!read.held) {
        if (read.lost && snapshot.legs.size === 0) set({ lockedOut: true });
        return;
      }
      const base =
        read.kind === 'all'
          ? new Map<number, T>()
          : new Map(read.lost ? read.atStart : snapshot.legs);
      if (read.kind === 'all' && !read.lost) {
        for (const [legId, leg] of snapshot.legs) base.set(legId, leg);
      }
      for (const [legId, leg] of read.legs) base.set(legId, leg);
      if (base.size > 0) set({ legs: base, lockedOut: false });
      else if (read.lost) set({ lockedOut: true });
    },
  };
}
