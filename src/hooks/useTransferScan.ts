/**
 * "Find my transfers": scans the indexer's open legs with the selected key (`runTransferScan`,
 * shared with recovery), records the transfers found, and keeps the scan cursor so the next scan
 * reads only newer legs.
 *
 * The scan is bound to the key selected when it starts: if another key is selected (or the
 * worker holds another key) before it ends, its result is dropped. What is kept on the device
 * is the cursor and which legs the key matched, never amounts or leg bytes.
 */

import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useIndexer } from '@/hooks/useIndexer';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useResetScope } from '@/hooks/useResetScope';
import { useSettlement } from '@/hooks/useSettlement';
import { useSingleFlight } from '@/hooks/useSingleFlight';
import { useUnlockedAccount } from '@/hooks/useUnlockedAccount';
import type { ScanProgress } from '@/services/confidential/legChunks';
import type { FoundLeg } from '@/services/confidential/legScan';
import { legKey } from '@/services/confidential/settlement/legKey';
import { runTransferScan } from '@/services/confidential/transferScan';
import { isTransportFailure } from '@/services/indexer';
import { ownerKey } from '@/services/session/activityCache';
import type {
  StoredScan,
  StoredScanLeg,
} from '@/services/storage/inboxStorage';
import { loadScan } from '@/services/storage/inboxStorage';
import { getErrorMessage, isPasswordEntryCancelled } from '@/utils/error';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface LastScan {
  scanned: number;
  found: number;
  undecodable: number;
  /** The finalized block the scan's cursor stops at. */
  finalizedNumber: number;
  /** The block the indexer had processed when the scan ran. */
  indexerBlock: number;
  at: number;
}

/** A leg the key matched: from the stored scan, with the indexer's details if this session scanned it. */
interface KnownLeg extends StoredScanLeg {
  /** The indexer's view of the leg, and the block the indexer was at when this scan read it. */
  details?: FoundLeg & { indexerBlock: number };
}

const NOTHING_FOUND: KnownLeg[] = [];

export function useTransferScan(): {
  scan: () => Promise<void>;
  cancel: () => void;
  running: boolean;
  progress: ScanProgress | null;
  lastScan: LastScan | null;
  /** Every leg the selected key matched (stored and this session's), in memory. */
  found: KnownLeg[];
  error: string | null;
} {
  const { client, lastProcessedHeight, refresh } = useIndexer();
  const { polkadotApi, genesisHash } = usePolymesh();
  const { selectedKey, executeWithKey, keepUnlocked } = useConfidentialKey();
  const { recordDiscoveredTransfers } = useSettlement();
  const unlockedAccount = useUnlockedAccount();

  const accountKey = selectedKey?.publicKey ?? null;
  const [stored, setStored] = useState<StoredScan | null>(null);
  const [details, setDetails] = useState<
    Map<string, FoundLeg & { indexerBlock: number }>
  >(new Map());
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [lastScan, setLastScan] = useState<LastScan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const flight = useSingleFlight();
  const autoScanned = useRef<string | null>(null);

  // A new key or network: its own stored scan, and nothing of the last one in memory (none of
  // it renders before the reset).
  const current = useResetScope(() => {
    flight.cancel();
    setStored(
      accountKey && genesisHash ? loadScan(genesisHash, accountKey) : null,
    );
    setDetails(new Map());
    setLastScan(null);
    setProgress(null);
    setError(null);
  }, [accountKey, genesisHash, flight]);

  const scan = useCallback(async () => {
    if (!client || !polkadotApi || !genesisHash || !accountKey) return;
    if (lastProcessedHeight === null) return;
    const boundKey = accountKey;
    const boundGenesis = genesisHash;
    await flight.run(async (signal) => {
      setRunning(true);
      setError(null);
      setProgress({ scanned: 0, found: 0 });
      try {
        const { result, finalizedNumber, stored, discovered } =
          await executeWithKey({
            operation: (dart) =>
              runTransferScan({
                client,
                polkadotApi,
                dart,
                genesisHash: boundGenesis,
                accountPublicKey: boundKey,
                lastProcessedHeight,
                onProgress: (p) => {
                  if (!signal.aborted) setProgress(p);
                },
                signal,
              }),
          });
        if (signal.aborted) return;
        recordDiscoveredTransfers(boundKey, discovered);
        setStored(stored);
        setDetails((prev) => {
          const map = new Map(prev);
          for (const f of result.found) {
            map.set(legKey(f), { ...f, indexerBlock: lastProcessedHeight });
          }
          return map;
        });
        setLastScan({
          scanned: result.scanned,
          found: result.found.length,
          undecodable: result.undecodable,
          finalizedNumber,
          indexerBlock: lastProcessedHeight,
          at: Date.now(),
        });
      } catch (e) {
        if (signal.aborted || isPasswordEntryCancelled(e)) return;
        console.warn('[Transfer scan] failed:', e);
        setError(getErrorMessage(e));
        if (isTransportFailure(e)) void refresh();
      } finally {
        setRunning(false);
        setProgress(null);
      }
    });
  }, [
    client,
    polkadotApi,
    genesisHash,
    accountKey,
    lastProcessedHeight,
    flight,
    executeWithKey,
    recordDiscoveredTransfers,
    refresh,
  ]);

  const cancel = useCallback(() => flight.cancel(), [flight]);

  // Once per key, by itself, only if the key is kept unlocked: no password prompt appears
  // without a click. Not inside another action's one-operation unlock: the scan would hold the
  // keys after that action and lock them under what it shows.
  const owner =
    accountKey && genesisHash ? ownerKey(genesisHash, accountKey) : null;
  useEffect(() => {
    if (!client || !owner || unlockedAccount !== accountKey || !keepUnlocked)
      return;
    if (autoScanned.current === owner) return;
    autoScanned.current = owner;
    void scan();
  }, [client, owner, accountKey, unlockedAccount, keepUnlocked, scan]);

  const found = useMemo<KnownLeg[]>(
    () =>
      (stored?.legs ?? []).map((l) => {
        const d = details.get(legKey(l));
        return d ? { ...l, details: d } : l;
      }),
    [stored, details],
  );

  return current
    ? { scan, cancel, running, progress, lastScan, found, error }
    : {
        scan,
        cancel,
        running: false,
        progress: null,
        lastScan: null,
        found: NOTHING_FOUND,
        error: null,
      };
}
