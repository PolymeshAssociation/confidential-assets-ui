/**
 * The one loop that sends a leg source's legs to the worker in chunks, for every leg scan: the
 * transfer scans (`legScan.ts`, `chainLegScan.ts`), the key-holder scan (`keyHolderScan.ts`)
 * and the console's re-read of chain copies (`oversightScan.ts`).
 *
 * It owns the counting (`scanned`, `unreadable`), the resume cursor, the source's `total`, the
 * abort check before each chunk and the progress calls. What a chunk is sent to, and what a
 * result means, stays with the caller (`onChunk`), which checks the signal again after the
 * worker answers when it wants to (every scan but the chain-copy re-read does).
 *
 * Chunks stay well under the worker's per-call limit (`MAX_SCAN_LEGS`, 200).
 */

import type { AffirmRole } from '@/types/roles';
import type { LegScanResult } from './dartApi';
import type { LegPages, SourceLeg } from './legSource';

/** How many legs go to the worker at a time: progress moves, and a cancel takes effect, between. */
export const SCAN_CHUNK = 50;

export interface ScanProgress {
  scanned: number;
  total?: number;
  found: number;
}

/** The roles a worker result gives the key in a leg: the same mapping for both scans. */
export function rolesOf(result: LegScanResult): AffirmRole[] {
  if (!result.ok) return [];
  const roles: AffirmRole[] = [];
  if (result.role === 'Sender') roles.push('sender');
  if (result.role === 'Receiver') roles.push('receiver');
  if (result.mediatorIndex !== undefined) roles.push('mediator');
  return roles;
}

/** @throws Error when the worker answered for another number of legs than were sent */
export function assertSameLength(
  results: readonly unknown[],
  sent: readonly unknown[],
): void {
  if (results.length !== sent.length) {
    throw new Error('The worker answered for a different number of legs.');
  }
}

export interface LegChunkTotals {
  /** Every leg the source gave, unreadable ones included. */
  scanned: number;
  /** Legs the source could not read, plus those `onChunk` counted. */
  unreadable: number;
  /** Legs `onChunk` counted as found. */
  found: number;
  /** The source's last cursor (indexer only): resume after it. */
  cursor: string | undefined;
  /** The source's last `total`, when it gave one. */
  total?: number;
  /** False when the source stopped at its bound before giving every leg. */
  complete: boolean;
  /** The source's last leg event (indexer), to continue a bounded scan after. */
  lastEventId?: string;
}

/**
 * Sends every leg of `pages` to `onChunk`, `chunkSize` at a time, in order.
 *
 * Progress is reported after each chunk, and after a page when its counts were not reported
 * yet (a page of unreadable legs only, or a first `total`).
 */
export async function forEachLegChunk(opts: {
  pages: LegPages;
  chunkSize: number;
  signal?: AbortSignal;
  onProgress?: (p: ScanProgress) => void;
  /** Sends one chunk; returns how many of its legs were unreadable and how many were found. */
  onChunk: (
    legs: SourceLeg[],
  ) => Promise<{ unreadable: number; found: number }>;
}): Promise<LegChunkTotals> {
  const { pages, chunkSize, signal, onProgress, onChunk } = opts;
  let scanned = 0;
  let unreadable = 0;
  let found = 0;
  let cursor: string | undefined;
  let total: number | undefined;
  let reported: ScanProgress = { scanned: 0, found: 0 };

  const report = () => {
    reported = { scanned, total, found };
    onProgress?.(reported);
  };

  const end = await pages(async (page) => {
    if (page.total !== undefined) total = page.total;
    unreadable += page.unreadable;
    scanned += page.unreadable;
    for (let start = 0; start < page.legs.length; start += chunkSize) {
      signal?.throwIfAborted();
      const chunk = page.legs.slice(start, start + chunkSize);
      const counts = await onChunk(chunk);
      unreadable += counts.unreadable;
      found += counts.found;
      scanned += chunk.length;
      report();
    }
    if (page.cursor !== undefined) cursor = page.cursor;
    if (
      reported.scanned !== scanned ||
      reported.total !== total ||
      reported.found !== found
    ) {
      report();
    }
  });

  return {
    scanned,
    unreadable,
    found,
    cursor,
    ...(total !== undefined ? { total } : {}),
    complete: end.complete,
    ...(end.lastEventId !== undefined ? { lastEventId: end.lastEventId } : {}),
  };
}

/** One page holding `legs`: a fixed list as a leg source. */
export function legListPages(legs: SourceLeg[]): LegPages {
  return async (onPage) => {
    await onPage({ legs, unreadable: 0 });
    return { complete: true };
  };
}
