/**
 * The console's finished transfers the key reads, from the indexer's copy (`runFinishedScan`:
 * opt-in, indexer only, at most `FINISHED_SCAN_MAX` legs a run), and "read again without a
 * limit" for a leg over the amount limit.
 *
 * Decrypted values are kept in memory only (`finishedOversightMemory`), as the open scan's are,
 * and shown only if the account was still unlocked at the operation's last step (`held`,
 * `activityScreen.ts`); a lock clears them.
 */

import { useAsset } from '@/hooks/useAsset';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useIndexer } from '@/hooks/useIndexer';
import { useKeyHolderBounds } from '@/hooks/useKeyHolderBounds';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useResetScope } from '@/hooks/useResetScope';
import { dartWorker } from '@/services/confidential/dartWorkerClient';
import { readLegUnbounded } from '@/services/confidential/keyHolderScan';
import type {
  FinishedLeg,
  FinishedScanResult,
} from '@/services/confidential/oversightScan';
import { runFinishedScan } from '@/services/confidential/oversightScan';
import { legKey } from '@/services/confidential/settlement/legKey';
import { ownerKey } from '@/services/session/activityCache';
import type { ActivityState } from '@/services/session/activityScreen';
import { createActivityScreen } from '@/services/session/activityScreen';
import {
  FINISHED_KEY,
  finishedOversightMemory,
} from '@/services/session/oversightMemory';
import { getErrorMessage, isPasswordEntryCancelled } from '@/utils/error';
import { hexToU8a } from '@polkadot/util';
import { useEffect, useState, useSyncExternalStore } from 'react';

export function useFinishedOversightLegs(): {
  /** The legs read, or null before a scan. */
  walk: FinishedScanResult | null;
  state: ActivityState;
  error: string | null;
  /** A "read without a limit" is running. */
  busy: boolean;
  /** Scans from the start, or (`more`) after the last leg read. */
  run: (more: boolean) => Promise<void>;
  readWithoutLimit: (leg: FinishedLeg) => Promise<void>;
} {
  const { client } = useIndexer();
  const { polkadotApi, genesisHash } = usePolymesh();
  const { selectedKey, executeWithKey } = useConfidentialKey();
  const { getBounds } = useKeyHolderBounds();
  const { ensureAssetDetails } = useAsset();
  const account = selectedKey?.publicKey ?? null;
  const owner = account && genesisHash ? ownerKey(genesisHash, account) : null;
  const [screen] = useState(() =>
    createActivityScreen<FinishedScanResult>(dartWorker),
  );
  const snap = useSyncExternalStore(
    screen.subscribe,
    screen.getSnapshot,
    screen.getSnapshot,
  );
  const [busy, setBusy] = useState(false);

  // Another key or network: nothing of the last one, also in the render before the reset.
  const current = useResetScope(() => {
    finishedOversightMemory.keepFor(owner);
    const cached =
      owner && account
        ? finishedOversightMemory.get(owner, account, FINISHED_KEY)
        : undefined;
    screen.reset(account, cached);
  }, [screen, owner, account]);
  const walk = current ? snap.walk : null;
  const state = current ? snap.state : 'idle';
  const error = current ? snap.error : null;

  // Names, symbols and decimals are public: read from the chain.
  useEffect(() => {
    void ensureAssetDetails(
      (walk?.legs ?? []).flatMap((l) =>
        l.values ? [String(l.values.assetId)] : [],
      ),
    );
  }, [walk, ensureAssetDetails]);

  const run = async (more: boolean) => {
    if (!client || !polkadotApi || !account || !owner) return;
    const token = screen.begin();
    if (token === null) return;
    const previous = more ? walk : null;
    try {
      const { maxAmount } = await getBounds();
      const { result, held } = await executeWithKey({
        operation: async (dart) => {
          const result = await runFinishedScan({
            client,
            polkadotApi,
            dart,
            accountPublicKey: account,
            maxAmount,
            afterEventId: previous?.lastEventId,
          });
          return { result, held: screen.held(account) };
        },
      });
      const next: FinishedScanResult = previous
        ? {
            ...result,
            legs: [...previous.legs, ...result.legs],
            scanned: previous.scanned + result.scanned,
            unreadable: previous.unreadable + result.unreadable,
          }
        : result;
      if (held) finishedOversightMemory.set(owner, account, FINISHED_KEY, next);
      screen.end(token, { kind: 'walk', walk: next, held });
    } catch (e) {
      if (isPasswordEntryCancelled(e)) {
        screen.end(token, { kind: 'cancelled' });
        return;
      }
      screen.end(token, { kind: 'error', error: getErrorMessage(e) });
    }
  };

  const readWithoutLimit = async (leg: FinishedLeg) => {
    if (!walk || !account || !owner) return;
    setBusy(true);
    const token = screen.begin();
    if (token === null) {
      setBusy(false);
      return;
    }
    try {
      const { maxAssetId } = await getBounds();
      const { values, held } = await executeWithKey({
        operation: async (dart) => {
          const values = await readLegUnbounded({
            dart,
            legBytes: hexToU8a(leg.encryptedHex),
            maxAssetId,
          });
          return { values, held: screen.held(account) };
        },
      });
      const next: FinishedScanResult = {
        ...walk,
        legs: walk.legs.map((l) =>
          legKey(l) === legKey(leg) && values
            ? { ...l, read: 'yes' as const, values }
            : l,
        ),
      };
      if (held) finishedOversightMemory.set(owner, account, FINISHED_KEY, next);
      screen.end(token, { kind: 'walk', walk: next, held });
    } catch (e) {
      if (isPasswordEntryCancelled(e)) {
        screen.end(token, { kind: 'cancelled' });
      } else {
        screen.end(token, { kind: 'error', error: getErrorMessage(e) });
      }
    } finally {
      setBusy(false);
    }
  };

  return { walk, state, error, busy, run, readWithoutLimit };
}
