/**
 * "Find my transfers" (`docs/RECOVERY.md` step 4), shared by the Transfers page
 * (`useTransferScan`) and recovery (`useStateRecovery`).
 *
 * Through the indexer: the stored scan's cursor is the resume point, the indexer's open legs
 * after it are tested with the key (`scanOpenLegs`, `identifyRole` and `mediatorIndex` in the
 * worker), the legs found are merged into the stored scan and the cursor moves on
 * (`inboxStorage`, `polymesh_transfer_scan_<genesis>_<account>`). From chain storage alone:
 * `scanChainOpenLegs` (`legScan.ts`), whose legs are merged without moving the cursor.
 *
 * What is kept on the device is the cursor and which legs the key matched, never amounts or
 * leg bytes.
 */

import type { IndexerClient } from '@/services/indexer';
import type {
  StoredScan,
  StoredScanLeg,
} from '@/services/storage/inboxStorage';
import {
  loadScan,
  saveScan,
  scanResumePoint,
} from '@/services/storage/inboxStorage';
import type { AffirmRole } from '@/types/roles';
import type { ApiPromise } from '@polkadot/api';
import type { DartApi } from './dartApi';
import { assertWorkerHolds } from './dartApi';
import { readFinalizedBlock } from './finalizedBlock';
import type { ScanProgress } from './legChunks';
import type { ScanResult } from './legScan';
import { scanOpenLegs } from './legScan';
import { legKey } from './settlement/legKey';

/** A transfer to record (`recordDiscoveredTransfers`). */
export interface DiscoveredTransfer {
  settlementId: string;
  roles: AffirmRole[];
  createdAtMs: number;
}

/** The stored legs with the found ones added (a found leg replaces a stored one). */
export function mergeLegs(
  stored: readonly StoredScanLeg[],
  found: readonly (StoredScanLeg & { mediatorIndex?: number })[],
): StoredScanLeg[] {
  const byKey = new Map(stored.map((l) => [legKey(l), l]));
  for (const f of found) {
    byKey.set(legKey(f), {
      settlementId: f.settlementId,
      legId: f.legId,
      roles: [...f.roles],
      ...(f.mediatorIndex !== undefined
        ? { mediatorIndex: f.mediatorIndex }
        : {}),
    });
  }
  return [...byKey.values()];
}

/**
 * One indexer scan with the unlocked key: resumes from the stored cursor, saves the merged
 * scan, and returns what to record.
 * @throws Error when the worker holds another key than `accountPublicKey`
 */
export async function runTransferScan(params: {
  client: IndexerClient;
  polkadotApi: ApiPromise;
  dart: Pick<DartApi, 'scanLegs' | 'publicKeys'>;
  genesisHash: string;
  accountPublicKey: string;
  /** The indexer's processed height (`scanResumePoint`). */
  lastProcessedHeight: number;
  onProgress?: (p: ScanProgress) => void;
  signal?: AbortSignal;
}): Promise<{
  result: ScanResult;
  finalizedNumber: number;
  stored: StoredScan;
  discovered: DiscoveredTransfer[];
  /** The scan started after an earlier one's cursor: `result` holds only the new legs. */
  resumed: boolean;
}> {
  const {
    client,
    polkadotApi,
    dart,
    genesisHash,
    accountPublicKey,
    lastProcessedHeight,
    onProgress,
    signal,
  } = params;
  // The worker must hold the key the scan started with.
  await assertWorkerHolds(
    dart,
    accountPublicKey,
    'Another key was selected: the scan stopped.',
  );
  const previous = loadScan(genesisHash, accountPublicKey);
  const resume = scanResumePoint({ stored: previous, lastProcessedHeight });
  const finalized = await readFinalizedBlock(polkadotApi);
  const result = await scanOpenLegs({
    client,
    dart,
    afterEventId: resume,
    finalizedNumber: finalized.number,
    onProgress,
    signal,
  });
  const stored: StoredScan = {
    version: 1,
    cursor: result.cursor ?? null,
    scannedAt: Date.now(),
    legs: mergeLegs(resume ? (previous?.legs ?? []) : [], result.found),
  };
  if (!signal?.aborted) saveScan(genesisHash, accountPublicKey, stored);
  return {
    result,
    finalizedNumber: finalized.number,
    stored,
    resumed: resume !== undefined,
    discovered: result.found.map((f) => ({
      settlementId: f.settlementId,
      roles: f.roles,
      createdAtMs: f.createdAtMs,
    })),
  };
}

/**
 * Merges the legs a chain scan found (`scanChainOpenLegs`) into the stored scan without moving
 * its cursor (the chain scan has no indexer cursor), and returns what to record. The chain gives
 * no creation date: `now` stands in for it.
 */
export function mergeChainScan(params: {
  genesisHash: string;
  accountPublicKey: string;
  found: readonly StoredScanLeg[];
  now?: number;
}): { stored: StoredScan; discovered: DiscoveredTransfer[] } {
  const { genesisHash, accountPublicKey, found, now = Date.now() } = params;
  const previous = loadScan(genesisHash, accountPublicKey);
  const stored: StoredScan = {
    version: 1,
    cursor: previous?.cursor ?? null,
    scannedAt: previous?.scannedAt ?? now,
    legs: mergeLegs(previous?.legs ?? [], found),
  };
  saveScan(genesisHash, accountPublicKey, stored);
  return {
    stored,
    discovered: found.map((f) => ({
      settlementId: f.settlementId,
      roles: [...f.roles],
      createdAtMs: now,
    })),
  };
}
