/**
 * The mediator decisions made from the console in this session, as a small store that follows
 * the worker (as `activityScreen.ts` does).
 *
 * An entry keeps only what the chain makes public with the decision: the transfer, the leg,
 * accept or reject, and when. No decrypted value (asset, amount, parties) is kept.
 *
 * Rules:
 * - Another key or network (`reset`) clears the log.
 * - A lock, or another key unlocked, clears it at the next change the worker reports. A
 *   one-operation unlock locks before the decision returns, so its own entry is shown until the
 *   worker's next change, as the console's rows are.
 */

import type { UnlockSource } from './activityCache';

export interface MediatorDecision {
  settlementId: string;
  legId: number;
  accept: boolean;
  /** When the decision was sent (ms), for its chain record. */
  since: number;
}

export interface MediatorDecisionLog {
  getSnapshot(): readonly MediatorDecision[];
  subscribe(listener: () => void): () => void;
  /** Another key or network: the log is cleared. */
  reset(account: string | null): void;
  /** Records a decision (the latest first; one entry per leg). Ignored with no account. */
  add(decision: MediatorDecision): void;
}

/** Transfers this log holds a rejection for: none of their legs can be decided any more. */
export function rejectedSettlements(
  log: readonly MediatorDecision[],
): ReadonlySet<string> {
  return new Set(log.filter((d) => !d.accept).map((d) => d.settlementId));
}

export function createMediatorDecisionLog(
  source: UnlockSource,
): MediatorDecisionLog {
  let entries: readonly MediatorDecision[] = [];
  let account: string | null = null;
  const listeners = new Set<() => void>();
  let detach: (() => void) | null = null;

  const set = (next: readonly MediatorDecision[]) => {
    entries = next;
    for (const listener of listeners) listener();
  };

  const onWorker = () => {
    if (entries.length === 0) return;
    if (account !== null && source.unlockedAccount() === account) return;
    set([]);
  };

  return {
    getSnapshot: () => entries,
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
      if (entries.length > 0) set([]);
    },
    add(decision) {
      if (account === null) return;
      const clean: MediatorDecision = {
        settlementId: decision.settlementId,
        legId: decision.legId,
        accept: decision.accept,
        since: decision.since,
      };
      set([
        clean,
        ...entries.filter(
          (d) =>
            !(d.settlementId === clean.settlementId && d.legId === clean.legId),
        ),
      ]);
    },
  };
}
