/**
 * A finalized transfer's legs, which the chain has removed, decrypted from the indexer's copy.
 * Plain logic behind `useIndexerFinalizedLegs`; no React, no storage.
 *
 * Each leg is decrypted as its sender or receiver first, then as an auditor or mediator
 * (`decryptEncryptedLegLazily`, with the key's bounds). A leg the key reads but whose amount is
 * over the limit (`AmountMismatch`) can be read again without one (`decryptLegAsKeyHolder` with
 * `maxAmount: null`).
 *
 * What is shown follows `activityScreen`'s rules, as every other decrypting view does: a lock
 * (or another key unlocked) clears the legs at once; another key selected (`reset`) clears them
 * and drops a read still running; a read whose keys were locked before its last step shows
 * nothing, and so does a read locked after its keyed operation returned (while the asset details
 * load). A one-operation unlock shows its own result.
 */

import type { DartApi } from '@/services/confidential/dartApi';
import { legBytesFromIndexerHex } from '@/services/confidential/indexerLegBytes';
import type { LegDecryptBounds } from '@/services/confidential/settlement';
import {
  NotInvolvedInLegError,
  decryptEncryptedLegLazily,
  decryptLegAsKeyHolder,
} from '@/services/confidential/settlement';
import type { SettlementLegDetails } from '@/types/settlement';
import {
  getErrorMessage,
  isDartError,
  isPasswordEntryCancelled,
} from '@/utils/error';
import type { UnlockSource } from './activityCache';
import type { ActivityScreenState } from './activityScreen';
import { createActivityScreen } from './activityScreen';

export type FinalizedLegResult =
  | { legId: number; details: SettlementLegDetails }
  | { legId: number; unreadable: true }
  | { legId: number; overLimit: true; encryptedHex: string }
  | { legId: number; failed: string };

/** The indexer's copy of one leg. */
export interface IndexedLeg {
  legId: number;
  encryptedData: string;
}

type LegDart = Pick<DartApi, 'decryptLegAsParty' | 'decryptLegAsKeyHolder'>;

/** What a read needs from the app: the indexer, the keyed worker, the bounds, asset names. */
export interface FinalizedLegsDeps {
  /** The indexer's legs of the transfer (none or null: it has none). */
  fetchLegs(): Promise<readonly IndexedLeg[] | null>;
  executeWithKey<T>(operation: (dart: LegDart) => Promise<T>): Promise<T>;
  getBounds(): Promise<LegDecryptBounds>;
  /** Loads names, symbols and decimals of these assets. */
  loadAssets(assetIds: string[]): Promise<void>;
}

export const NO_INDEXED_LEGS = 'The indexer has no legs for this transfer.';

/** One leg's result: read, unreadable, over the limit, or failed. */
async function readLeg(
  legId: number,
  encryptedHex: string,
  decrypt: () => Promise<{ leg: SettlementLegDetails }>,
): Promise<FinalizedLegResult> {
  try {
    return { legId, details: (await decrypt()).leg };
  } catch (e) {
    if (e instanceof NotInvolvedInLegError) return { legId, unreadable: true };
    if (isDartError(e) && e.code === 'AmountMismatch') {
      return { legId, overLimit: true, encryptedHex };
    }
    if (isPasswordEntryCancelled(e)) throw e;
    return { legId, failed: getErrorMessage(e) };
  }
}

const assetIdsOf = (results: readonly FinalizedLegResult[]) =>
  results.flatMap((r) => ('details' in r ? [r.details.assetId] : []));

export interface FinalizedLegsReader {
  getSnapshot(): ActivityScreenState<FinalizedLegResult[]>;
  subscribe(listener: () => void): () => void;
  /** Another key (or none) selected: clears the legs and drops a read still running. */
  reset(account: string | null): void;
  /** Reads every leg of the transfer with `account`'s keys. */
  decrypt(account: string, deps: FinalizedLegsDeps): Promise<void>;
  /** Reads one over-the-limit leg again, without an amount limit. */
  readUnbounded(
    account: string,
    deps: FinalizedLegsDeps,
    legId: number,
    encryptedHex: string,
  ): Promise<void>;
}

export function createFinalizedLegsReader(
  source: UnlockSource,
): FinalizedLegsReader {
  const screen = createActivityScreen<FinalizedLegResult[]>(source);

  const fail = (token: number, e: unknown) =>
    screen.end(
      token,
      isPasswordEntryCancelled(e)
        ? { kind: 'cancelled' }
        : { kind: 'error', error: getErrorMessage(e) },
    );

  return {
    getSnapshot: screen.getSnapshot,
    subscribe: screen.subscribe,
    reset: (account) => screen.reset(account, undefined),

    async decrypt(account, deps) {
      const token = screen.begin();
      if (token === null) return;
      try {
        const legs = await deps.fetchLegs();
        if (!legs || legs.length === 0) {
          screen.end(token, { kind: 'error', error: NO_INDEXED_LEGS });
          return;
        }
        const { results, held } = await deps.executeWithKey(async (dart) => {
          const results: FinalizedLegResult[] = [];
          for (const leg of legs) {
            results.push(
              await readLeg(leg.legId, leg.encryptedData, () =>
                decryptEncryptedLegLazily(
                  leg.legId,
                  legBytesFromIndexerHex(leg.encryptedData),
                  dart,
                  { resolveBounds: () => deps.getBounds() },
                ),
              ),
            );
          }
          return { results, held: screen.held(account) };
        });
        // A lock from here on (while asset details load) is not the read's own.
        screen.ended(token);
        await deps.loadAssets(assetIdsOf(results));
        screen.end(token, { kind: 'walk', walk: results, held });
      } catch (e) {
        fail(token, e);
      }
    },

    async readUnbounded(account, deps, legId, encryptedHex) {
      const shown = screen.getSnapshot().walk;
      if (!shown) return;
      const token = screen.begin();
      if (token === null) return;
      try {
        const { result, held } = await deps.executeWithKey(async (dart) => {
          const { maxAssetId } = await deps.getBounds();
          const result = await readLeg(legId, encryptedHex, () =>
            decryptLegAsKeyHolder(
              legId,
              legBytesFromIndexerHex(encryptedHex),
              dart,
              { maxAmount: null, maxAssetId },
            ),
          );
          return { result, held: screen.held(account) };
        });
        screen.ended(token);
        await deps.loadAssets(assetIdsOf([result]));
        // The legs shown when the read started: a one-operation unlock's own lock (after the
        // last step, so `held` is true) clears the screen before this point, yet the result is
        // shown, with the other legs. A lock before the last step (`held` false) shows nothing.
        const next = shown.map((l) => (l.legId === legId ? result : l));
        screen.end(token, { kind: 'walk', walk: next, held });
      } catch (e) {
        fail(token, e);
      }
    },
  };
}
