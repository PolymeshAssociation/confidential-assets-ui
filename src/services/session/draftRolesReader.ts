/**
 * The selected key's part in a settlement draft ("Check my part"): each leg it reads, with the
 * amount, the asset and the counterparties' keys, decrypted. Plain logic behind the draft
 * dialog; no React, no storage.
 *
 * What is shown follows `activityScreen`'s rules, as every other decrypting view does: a lock
 * (or another key unlocked, or a worker crash) clears the legs at once, also while a read runs;
 * another key or draft (`reset`) clears them and drops a read still running; a read whose keys
 * were locked before its last step, or after its keyed operation returned, shows nothing. A
 * one-operation unlock shows its own result. The values live in memory only.
 */

import type { DraftLegRole } from '@/services/confidential/settlement';
import type { UnlockSource } from './activityCache';
import type { ActivityScreenState } from './activityScreen';
import { createActivityScreen } from './activityScreen';

/**
 * Runs the read with the account's keys (one password prompt at most). `lastStep` runs inside
 * the keyed operation, after the legs are decrypted, and its value is returned.
 */
export type ReadDraftRoles = <T>(
  lastStep: (roles: DraftLegRole[]) => T,
) => Promise<T>;

export interface DraftRolesReader {
  getSnapshot(): ActivityScreenState<DraftLegRole[]>;
  subscribe(listener: () => void): () => void;
  /** Another key (or none), or another draft: clears the legs and drops a read still running. */
  reset(account: string | null): void;
  /**
   * Reads the key's legs. Resolves with what is shown (null: nothing, or a read already
   * running); rejects with the read's failure (a cancelled prompt too), nothing shown.
   */
  read(
    account: string,
    readWithKey: ReadDraftRoles,
  ): Promise<DraftLegRole[] | null>;
}

export function createDraftRolesReader(source: UnlockSource): DraftRolesReader {
  const screen = createActivityScreen<DraftLegRole[]>(source);
  return {
    getSnapshot: screen.getSnapshot,
    subscribe: screen.subscribe,
    reset: (account) => screen.reset(account, undefined),
    async read(account, readWithKey) {
      const token = screen.begin();
      if (token === null) return null;
      try {
        const { roles, held } = await readWithKey((roles) => ({
          roles,
          held: screen.held(account),
        }));
        screen.ended(token);
        screen.end(token, { kind: 'walk', walk: roles, held });
        return screen.getSnapshot().walk === roles ? roles : null;
      } catch (e) {
        // The dialog shows the failure: the screen only goes back to what it showed.
        screen.ended(token);
        screen.end(token, { kind: 'cancelled' });
        throw e;
      }
    },
  };
}
