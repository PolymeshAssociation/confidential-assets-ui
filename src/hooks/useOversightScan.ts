/**
 * The auditor and mediator console's scan, bound to the key selected when it starts (as
 * `useTransferScan` is): the worker must hold that key, and a result for another key is
 * dropped.
 *
 * The decrypted legs are kept in memory only (`oversightMemory.ts`) and shown only if the
 * account was still unlocked at the scan's last step (`activityScreen.ts`); a lock clears them,
 * also during a scan. What the device keeps is the cursor and which legs matched
 * (`oversightStorage.ts`): after a reload those show as locked until a scan reads them again.
 */

import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useIndexer } from '@/hooks/useIndexer';
import { useKeyHolderBounds } from '@/hooks/useKeyHolderBounds';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useResetScope } from '@/hooks/useResetScope';
import { useSingleFlight } from '@/hooks/useSingleFlight';
import { useUnlockedAccount } from '@/hooks/useUnlockedAccount';
import { dartWorker } from '@/services/confidential/dartWorkerClient';
import type { ScanProgress } from '@/services/confidential/legChunks';
import type {
  OversightLeg,
  OversightScanResult,
  OversightSource,
} from '@/services/confidential/oversightScan';
import {
  refreshOversightLegs,
  rereadOversightLeg,
  runOversightScan,
} from '@/services/confidential/oversightScan';
import { isTransportFailure } from '@/services/indexer';
import { ownerKey } from '@/services/session/activityCache';
import { createActivityScreen } from '@/services/session/activityScreen';
import {
  OPEN_KEY,
  openOversightMemory,
} from '@/services/session/oversightMemory';
import type { StoredOversightScan } from '@/services/storage/oversightStorage';
import { loadOversightScan } from '@/services/storage/oversightStorage';
import { getErrorMessage, isPasswordEntryCancelled } from '@/utils/error';
import type { BalanceLike } from '@polymesh/dart-wasm';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

function sameLeg(
  a: { settlementId: string; legId: number },
  b: { settlementId: string; legId: number },
): boolean {
  return a.settlementId === b.settlementId && a.legId === b.legId;
}

export function useOversightScan(): {
  source: OversightSource;
  scan: () => Promise<void>;
  cancel: () => void;
  running: boolean;
  progress: ScanProgress | null;
  result: OversightScanResult | null;
  /** The device's record: what to show as locked before a scan. */
  stored: StoredOversightScan | null;
  error: string | null;
  /** Reads an over-the-limit leg again from the chain without an amount limit. */
  readWithoutLimit: (leg: OversightLeg) => Promise<void>;
  /** Re-reads the chain state of every shown leg of a transfer (after a decision). */
  refreshSettlement: (settlementId: string) => Promise<void>;
} {
  const { client, status, lastProcessedHeight, refresh } = useIndexer();
  const { polkadotApi, genesisHash } = usePolymesh();
  const { selectedKey, executeWithKey, keepUnlocked } = useConfidentialKey();
  const { getBounds } = useKeyHolderBounds();
  const unlockedAccount = useUnlockedAccount();
  const account = selectedKey?.publicKey ?? null;
  const owner = account && genesisHash ? ownerKey(genesisHash, account) : null;
  // The provider gives a client only while the indexer is ready.
  const ready = client !== null;
  const source: OversightSource = ready ? 'indexer' : 'chain';

  const [screen] = useState(() =>
    createActivityScreen<OversightScanResult>(dartWorker),
  );
  const snap = useSyncExternalStore(
    screen.subscribe,
    screen.getSnapshot,
    screen.getSnapshot,
  );
  const [stored, setStored] = useState<StoredOversightScan | null>(null);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const flight = useSingleFlight();
  const autoScanned = useRef<string | null>(null);

  // Another key or network: its own record, and nothing decrypted of the last one (none of it
  // renders before the reset).
  const current = useResetScope(() => {
    flight.cancel();
    openOversightMemory.keepFor(owner);
    const cached =
      owner && account
        ? openOversightMemory.get(owner, account, OPEN_KEY)
        : undefined;
    screen.reset(account, cached);
    setStored(
      account && genesisHash ? loadOversightScan(genesisHash, account) : null,
    );
    setProgress(null);
  }, [screen, owner, account, genesisHash, flight]);

  /** Shows `next` and keeps it while the account is unlocked. */
  const show = useCallback(
    (token: number, next: OversightScanResult, held: boolean) => {
      if (held && owner && account) {
        openOversightMemory.set(owner, account, OPEN_KEY, next);
      }
      screen.end(token, { kind: 'walk', walk: next, held });
    },
    [screen, owner, account],
  );

  const scan = useCallback(async () => {
    if (!polkadotApi || !genesisHash || !account || !owner) return;
    await flight.run(async (signal) => {
      const token = screen.begin();
      if (token === null) return;
      const boundAccount = account;
      setProgress({ scanned: 0, found: 0 });
      try {
        const { maxAmount } = await getBounds();
        const { result, held } = await executeWithKey({
          operation: async (dart) => {
            const result = await runOversightScan({
              polkadotApi,
              client,
              lastProcessedHeight: lastProcessedHeight ?? undefined,
              dart,
              genesisHash,
              accountPublicKey: boundAccount,
              maxAmount,
              onProgress: (p) => {
                if (!signal.aborted) setProgress(p);
              },
              signal,
            });
            // The last step: a Lock before this point hides the result.
            return { result, held: screen.held(boundAccount) };
          },
        });
        // From here a lock is not the scan's own: it hides the result.
        screen.ended(token);
        if (signal.aborted) {
          screen.end(token, { kind: 'cancelled' });
          return;
        }
        setStored(result.stored);
        show(token, result, held);
      } catch (e) {
        screen.ended(token);
        if (signal.aborted || isPasswordEntryCancelled(e)) {
          screen.end(token, { kind: 'cancelled' });
          return;
        }
        console.warn('[Oversight] scan failed:', e);
        screen.end(token, { kind: 'error', error: getErrorMessage(e) });
        if (isTransportFailure(e)) void refresh();
      } finally {
        setProgress(null);
      }
    });
  }, [
    polkadotApi,
    genesisHash,
    account,
    owner,
    flight,
    screen,
    getBounds,
    executeWithKey,
    client,
    lastProcessedHeight,
    show,
    refresh,
  ]);

  const cancel = useCallback(() => flight.cancel(), [flight]);

  /** Replaces the given legs of the shown result (each removed for `null`). */
  const update = useCallback(
    async (
      pick: (l: OversightLeg) => boolean,
      read: (
        targets: OversightLeg[],
        dart?: Parameters<typeof rereadOversightLeg>[0]['dart'],
      ) => Promise<(OversightLeg | null)[]>,
      withKey: boolean,
    ) => {
      const current = screen.getSnapshot().walk;
      if (!current || !account) return;
      const targets = current.legs.filter(pick);
      if (targets.length === 0) return;
      const token = screen.begin();
      if (token === null) return;
      try {
        const { next, held } = withKey
          ? await executeWithKey({
              operation: async (dart) => ({
                next: await read(targets, dart),
                held: screen.held(account),
              }),
            })
          : { next: await read(targets), held: screen.held(account) };
        // From here a lock is not the read's own: it hides the result.
        screen.ended(token);
        const legs = current.legs.flatMap((l) => {
          const i = targets.findIndex((t) => sameLeg(t, l));
          if (i < 0) return [l];
          const n = next[i];
          return n ? [n] : [];
        });
        show(token, { ...current, legs }, held);
      } catch (e) {
        screen.ended(token);
        if (isPasswordEntryCancelled(e)) {
          screen.end(token, { kind: 'cancelled' });
          return;
        }
        screen.end(token, { kind: 'error', error: getErrorMessage(e) });
      }
    },
    [screen, account, executeWithKey, show],
  );

  const readWithoutLimit = useCallback(
    async (leg: OversightLeg) => {
      if (!polkadotApi) return;
      const maxAssetId = screen.getSnapshot().walk?.maxAssetId ?? null;
      const bounds: {
        maxAmount: BalanceLike | null;
        maxAssetId: number | null;
      } = { maxAmount: null, maxAssetId };
      await update(
        (l) => sameLeg(l, leg),
        async ([target], dart) => [
          await rereadOversightLeg({ polkadotApi, dart, leg: target, bounds }),
        ],
        true,
      );
    },
    [polkadotApi, screen, update],
  );

  const refreshSettlement = useCallback(
    async (settlementId: string) => {
      if (!polkadotApi) return;
      await update(
        (l) => l.settlementId === settlementId,
        (targets) => refreshOversightLegs({ polkadotApi, legs: targets }),
        false,
      );
    },
    [polkadotApi, update],
  );

  // Once per key and network, by itself, only if the key is kept unlocked: no password
  // prompt appears without a click.
  useEffect(() => {
    if (!polkadotApi || !account || unlockedAccount !== account) return;
    // Not inside another action's one-operation unlock (useTransferScan says why).
    if (!keepUnlocked) return;
    if (status.state === 'checking') return;
    if (autoScanned.current === owner) return;
    if (screen.getSnapshot().walk) return;
    autoScanned.current = owner;
    void scan();
  }, [
    polkadotApi,
    account,
    unlockedAccount,
    keepUnlocked,
    owner,
    status.state,
    screen,
    scan,
  ]);

  return {
    source,
    scan,
    cancel,
    running: current && snap.state === 'loading',
    progress: current ? progress : null,
    result: current ? snap.walk : null,
    stored: current ? stored : null,
    error: current ? snap.error : null,
    readWithoutLimit,
    refreshSettlement,
  };
}
