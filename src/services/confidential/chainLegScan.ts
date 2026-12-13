/**
 * Which open legs is this account a party to, from chain storage alone (`docs/RECOVERY.md`
 * step 4 without an indexer).
 *
 * Reads every `confidentialAssets.settlementLegs` entry at one block (`entriesPaged`, 500 a
 * page). The chain keeps a leg only until its settlement is finalized, so these are the open
 * ones. The request is the same for every user: the node learns nothing about which legs are
 * this account's. Each leg's SCALE bytes (`value.unwrap().toU8a()`) go to the worker, which tests
 * them with the keys (`SettlementLegEncrypted.identifyRole` and `mediatorIndex`, worker op
 * `scanLegs`) without decrypting amounts.
 *
 * Kept apart from `legScan.ts` (the indexer scan) so that a chain-only caller loads no indexer
 * code. A found leg is a hint: every action re-reads the chain.
 */

import type { AffirmRole } from '@/types/roles';
import type { ApiPromise } from '@polkadot/api';
import type { DartApi } from './dartApi';
import type { ScanProgress } from './legChunks';
import {
  SCAN_CHUNK,
  assertSameLength,
  forEachLegChunk,
  rolesOf,
} from './legChunks';
import type { LegPages, SourceLeg } from './legSource';

/** Legs one chain scan reads at most. */
export const CHAIN_LEG_SCAN_MAX = 5_000;
/** `settlementLegs` entries per storage page. */
export const CHAIN_LEG_PAGE_SIZE = 500;

/** A leg the key matched, as the stored scan keeps it. */
export interface ChainFoundLeg {
  settlementId: string;
  legId: number;
  roles: AffirmRole[];
  mediatorIndex?: number;
}

/** One `settlementLegs` entry: `bytes` is `null` when the value can't be read. */
export interface LegEntry {
  settlementId: string;
  legId: number;
  bytes: Uint8Array | null;
}

/**
 * One page of `settlementLegs` at `at`, after `startKey` (`entriesPaged`, `CHAIN_LEG_PAGE_SIZE`
 * a page). Shared with the auditor and mediator console (`legSource.ts`).
 */
export async function readChainLegPage(
  polkadotApi: ApiPromise,
  at: string,
  startKey: string | undefined,
): Promise<{ entries: LegEntry[]; lastKey: string | undefined }> {
  const apiAt = await polkadotApi.at(at);
  const page = await apiAt.query.confidentialAssets.settlementLegs.entriesPaged(
    {
      args: [],
      pageSize: CHAIN_LEG_PAGE_SIZE,
      ...(startKey ? { startKey } : {}),
    },
  );
  const entries = page.map(([key, value]): LegEntry => {
    const [ref, legId] = key.args;
    let bytes: Uint8Array | null = null;
    try {
      bytes = value.isSome ? value.unwrap().toU8a() : null;
    } catch {
      bytes = null;
    }
    return {
      settlementId: ref.toHex().toLowerCase(),
      legId: legId.toNumber(),
      bytes,
    };
  });
  return {
    entries,
    lastKey: page.length > 0 ? page[page.length - 1][0].toHex() : undefined,
  };
}

/**
 * The legs chain storage holds at `at` (the finalized head), up to `max`. Past it the result
 * is `complete: false`. No dates, no statuses: the chain keeps neither with the leg.
 *
 * Defined here, not in `legSource.ts` (which re-exports it for the console), so that the chain
 * scan loads no indexer code.
 */
export function chainLegPages(
  polkadotApi: ApiPromise,
  opts: { at: string; max?: number; signal?: AbortSignal },
): LegPages {
  const max = opts.max ?? CHAIN_LEG_SCAN_MAX;
  return async (onPage) => {
    let count = 0;
    let startKey: string | undefined;
    for (;;) {
      opts.signal?.throwIfAborted();
      const { entries, lastKey } = await readChainLegPage(
        polkadotApi,
        opts.at,
        startKey,
      );
      const room = max - count;
      const take = entries.slice(0, room);
      const legs: SourceLeg[] = [];
      let unreadable = 0;
      for (const e of take) {
        if (e.bytes === null) {
          unreadable += 1;
          continue;
        }
        legs.push({
          settlementId: e.settlementId,
          legId: e.legId,
          bytes: e.bytes,
          final: true,
        });
      }
      await onPage({ legs, unreadable });
      count += take.length;
      if (entries.length > room) return { complete: false };
      if (entries.length < CHAIN_LEG_PAGE_SIZE || !lastKey) {
        return { complete: true };
      }
      if (count >= max) return { complete: false };
      startKey = lastKey;
    }
  };
}

export async function scanChainOpenLegs({
  polkadotApi,
  dart,
  at,
  max = CHAIN_LEG_SCAN_MAX,
  onProgress,
  signal,
}: {
  polkadotApi: ApiPromise;
  dart: Pick<DartApi, 'scanLegs'>;
  /** The block to read at (the finalized head). */
  at: string;
  max?: number;
  onProgress?: (p: ScanProgress) => void;
  signal?: AbortSignal;
}): Promise<{
  found: ChainFoundLeg[];
  scanned: number;
  undecodable: number;
  /** False when the scan stopped at `max` legs before reading them all. */
  complete: boolean;
}> {
  const found: ChainFoundLeg[] = [];
  const totals = await forEachLegChunk({
    pages: chainLegPages(polkadotApi, { at, max, signal }),
    chunkSize: SCAN_CHUNK,
    signal,
    onProgress,
    onChunk: async (legs) => {
      const { results } = await dart.scanLegs({
        legs: legs.map((l) => l.bytes),
      });
      signal?.throwIfAborted();
      assertSameLength(results, legs);
      let unreadable = 0;
      let matched = 0;
      results.forEach((result, i) => {
        if (!result.ok) {
          unreadable += 1;
          return;
        }
        const roles = rolesOf(result);
        if (roles.length === 0) return;
        matched += 1;
        found.push({
          settlementId: legs[i].settlementId,
          legId: legs[i].legId,
          roles,
          ...(result.mediatorIndex !== undefined
            ? { mediatorIndex: result.mediatorIndex }
            : {}),
        });
      });
      return { unreadable, found: matched };
    },
  });
  return {
    found,
    scanned: totals.scanned,
    undecodable: totals.unreadable,
    complete: totals.complete,
  };
}
