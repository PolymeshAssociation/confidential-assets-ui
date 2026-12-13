/**
 * Which open legs is this account a party to?
 *
 * The indexer lists every leg of every `Pending`, `Executed` and `Rejected` settlement as
 * encrypted bytes (`fetchOpenLegs`); the request is the same for every user, so the indexer
 * learns nothing about which legs are this account's. Each leg is tested with the account's
 * keys in the worker: `SettlementLegEncrypted.identifyRole` (sender or receiver) and
 * `mediatorIndex`. Neither decrypts the amount (library docs, and `docs/RECOVERY.md` step 4,
 * "rebuild settlement records").
 *
 * The result is a hint for finding transfers, not account state: every action still opens the
 * details modal, which reads the chain.
 *
 * Without an indexer, `scanChainOpenLegs` (`chainLegScan.ts`) reads the open legs from chain
 * storage instead, with the same role mapping (`rolesOf`).
 *
 * Why a cursor is safe: a leg's bytes never change, so "not a party" is permanent for a key.
 * Legs above the finalized block are tested and returned (`final: false`) but do not move the
 * cursor, so a leg in a block that is later retracted is tested again.
 */

import type { IndexedAffirmation, IndexerClient } from '@/services/indexer';
import { OPEN_SETTLEMENT_STATUSES } from '@/services/indexer';
import type { AffirmRole } from '@/types/roles';
import type { DartApi } from './dartApi';
import type { ScanProgress } from './legChunks';
import {
  SCAN_CHUNK,
  assertSameLength,
  forEachLegChunk,
  rolesOf,
} from './legChunks';
import { indexerLegPages } from './legSource';

export interface FoundLeg {
  settlementId: string;
  legId: number;
  roles: AffirmRole[];
  mediatorIndex?: number;
  settlementStatus: string;
  memo: string | null;
  legCount: number;
  createdBlock: number;
  createdAtMs: number;
  /** The leg's block is at or below the finalized head. */
  final: boolean;
  affirmations: IndexedAffirmation[];
}

export interface ScanResult {
  found: FoundLeg[];
  scanned: number;
  /** Legs that could not be read: skipped. */
  undecodable: number;
  /** The last leg's `createdEventId` at or below `finalizedNumber`; resume from it. */
  cursor: string | undefined;
}

export async function scanOpenLegs({
  client,
  dart,
  afterEventId,
  finalizedNumber,
  onProgress,
  signal,
}: {
  client: IndexerClient;
  dart: Pick<DartApi, 'scanLegs'>;
  /** Resume point: a `cursor` of an earlier scan with the same key. */
  afterEventId?: string;
  /** The cursor never passes this block. */
  finalizedNumber: number;
  onProgress?: (p: ScanProgress) => void;
  signal?: AbortSignal;
}): Promise<ScanResult> {
  const found: FoundLeg[] = [];
  const totals = await forEachLegChunk({
    pages: indexerLegPages(client, {
      statuses: OPEN_SETTLEMENT_STATUSES,
      afterEventId,
      finalizedNumber,
      signal,
    }),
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
        const leg = legs[i];
        if (!result.ok) {
          unreadable += 1;
          return;
        }
        const roles = rolesOf(result);
        if (roles.length === 0) return;
        matched += 1;
        // The indexer source sets every field below.
        found.push({
          settlementId: leg.settlementId,
          legId: leg.legId,
          roles,
          ...(result.mediatorIndex !== undefined
            ? { mediatorIndex: result.mediatorIndex }
            : {}),
          settlementStatus: leg.settlement!.status,
          memo: leg.settlement!.memo,
          legCount: leg.settlement!.legCount,
          createdBlock: leg.createdBlock!,
          createdAtMs: leg.createdAtMs!,
          final: leg.final,
          affirmations: leg.affirmations!,
        });
      });
      return { unreadable, found: matched };
    },
  });

  return {
    found,
    scanned: totals.scanned,
    undecodable: totals.unreadable,
    cursor: totals.cursor ?? afterEventId,
  };
}
