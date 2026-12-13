/**
 * Where the auditor and mediator console reads encrypted legs from: one shape for both sources.
 *
 * - The indexer (`indexerLegPages`): every leg of the settlements in the statuses asked for
 *   (`fetchOpenLegs`, pages of 100), as encrypted bytes. The request is the same for every
 *   user: nothing in it names a key or a leg.
 * - Chain storage (`chainLegPages`, in `chainLegScan.ts`, which loads no indexer code): every
 *   `confidentialAssets.settlementLegs` entry at one block (`readChainLegPage`, pages of 500),
 *   up to `max`. The chain keeps a leg only until its
 *   settlement is finalized, so these are the open legs. The request is the same for every user.
 *
 * Which legs a key reads is decided in the worker, never by either source.
 */

import type { IndexedAffirmation, IndexerClient } from '@/services/indexer';
import { fetchOpenLegs } from '@/services/indexer';
import { legBytesFromIndexerHex } from './indexerLegBytes';

export interface SourceLeg {
  settlementId: string;
  legId: number;
  /** SCALE bytes, as the worker takes them. */
  bytes: Uint8Array;
  /** At or below the finalized block (always, for the chain source). */
  final: boolean;
  /** Indexer only. */
  createdEventId?: string;
  createdBlock?: number;
  createdAtMs?: number;
  settlement?: { status: string; memo: string | null; legCount: number };
  affirmations?: IndexedAffirmation[];
}

export interface LegPage {
  legs: SourceLeg[];
  /** Legs of this page whose bytes could not be read: skipped. */
  unreadable: number;
  /** How many legs the source holds in all, when it says. */
  total?: number;
  /**
   * Indexer only: the last `createdEventId` of this page at or below the finalized block,
   * unreadable legs included. A scan resumes after it.
   */
  cursor?: string;
}

/** Calls `onPage` with each page in order, the next fetched only after it returns. */
export type LegPages = (
  onPage: (page: LegPage) => Promise<void>,
) => Promise<{ complete: boolean; lastEventId?: string }>;

/** Thrown from `onPage` to end the paging early. */
class StopPaging extends Error {}

/**
 * The indexer's legs of `statuses`, oldest first, after `afterEventId`. With `max`, the paging
 * stops after the page that reaches it (`complete: false`, `lastEventId` to continue after).
 */
export function indexerLegPages(
  client: IndexerClient,
  opts: {
    statuses: readonly string[];
    afterEventId?: string;
    finalizedNumber: number;
    max?: number;
    signal?: AbortSignal;
  },
): LegPages {
  return async (onPage) => {
    let count = 0;
    let lastEventId: string | undefined;
    try {
      await fetchOpenLegs(client, {
        statuses: opts.statuses,
        afterEventId: opts.afterEventId,
        signal: opts.signal,
        onPage: async (rows, total) => {
          const legs: SourceLeg[] = [];
          let unreadable = 0;
          let cursor: string | undefined;
          for (const row of rows) {
            if (row.createdBlock <= opts.finalizedNumber) {
              cursor = row.createdEventId;
            }
            let bytes: Uint8Array;
            try {
              bytes = legBytesFromIndexerHex(row.encryptedData);
            } catch {
              unreadable += 1;
              continue;
            }
            legs.push({
              settlementId: row.settlementId,
              legId: row.legId,
              bytes,
              final: row.createdBlock <= opts.finalizedNumber,
              createdEventId: row.createdEventId,
              createdBlock: row.createdBlock,
              createdAtMs: row.createdAtMs,
              settlement: row.settlement,
              affirmations: row.affirmations,
            });
          }
          await onPage({
            legs,
            unreadable,
            ...(total !== undefined ? { total } : {}),
            ...(cursor !== undefined ? { cursor } : {}),
          });
          count += rows.length;
          if (rows.length > 0)
            lastEventId = rows[rows.length - 1].createdEventId;
          if (opts.max !== undefined && count >= opts.max) {
            throw new StopPaging();
          }
        },
      });
    } catch (e) {
      if (e instanceof StopPaging) return { complete: false, lastEventId };
      throw e;
    }
    return { complete: true, lastEventId };
  };
}
