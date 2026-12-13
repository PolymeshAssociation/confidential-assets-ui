/**
 * Key mode of the observer view: what the selected key reads of the rows already on screen.
 *
 * The reading and what is shown are `createObserverKeyReader`'s (services/session): in one keyed
 * operation the visible page's legs are scanned for the key's roles and the open transfer's legs
 * are decrypted, from the bytes the public view shows. No worker op is added; keys stay in the
 * worker.
 *
 * Decrypted values live in memory only, never in storage. They follow the worker as in every
 * other decrypting view: a lock (or another key unlocked, or a worker crash) clears them, also
 * during a read, and a read locked before its last step or after its keyed operation returned
 * shows nothing; a one-operation unlock shows its own read. They are also dropped when the mode
 * goes back to "Observer", and when the key or the network changes; no render shows one key's
 * or one transfer's values for another.
 */

import type {
  LegReading,
  ObserverSettlement,
  ViewMode,
} from '@/components/observer/observerView';
import {
  assetLabel,
  pageLegs,
  readRoleOf,
  rolesByTransfer,
} from '@/components/observer/observerView';
import { useAsset } from '@/hooks/useAsset';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useKeyHolderBounds } from '@/hooks/useKeyHolderBounds';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useResetScope } from '@/hooks/useResetScope';
import { dartWorker } from '@/services/confidential/dartWorkerClient';
import type { IndexedSettlementRow } from '@/services/indexer';
import { createObserverKeyReader } from '@/services/session/observerKeyReader';
import type { AssetDetails } from '@/types/asset';
import type { SettlementRole } from '@/types/settlement';
import { formatAmount } from '@/utils/tokenAmount';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

const NONE: ReadonlyMap<number, LegReading> = new Map();
const NO_ROLES: ReadonlyMap<string, readonly SettlementRole[]> = new Map();

export function useLegDecryption({
  mode,
  settlement,
  rows,
}: {
  mode: ViewMode;
  settlement: ObserverSettlement | null;
  rows: readonly IndexedSettlementRow[];
}): {
  readings: ReadonlyMap<number, LegReading>;
  roles: ReadonlyMap<string, readonly SettlementRole[]>;
  busy: boolean;
  error: string | null;
} {
  const { polkadotApi, genesisHash } = usePolymesh();
  const { selectedKey, executeWithKey } = useConfidentialKey();
  const { getAssetDetails } = useAsset();
  // The key's amount limit, shared with the transfer details and the console.
  const { getBounds } = useKeyHolderBounds();
  const [reader] = useState(() =>
    createObserverKeyReader<AssetDetails>(dartWorker),
  );
  const { walk, state, error } = useSyncExternalStore(
    reader.subscribe,
    reader.getSnapshot,
    reader.getSnapshot,
  );

  const keyId = selectedKey?.publicKey ?? null;
  const active = mode === 'key' && keyId !== null && polkadotApi !== null;

  // Back to "Observer", another key, another network: drop everything.
  const current = useResetScope(
    () => reader.reset(keyId),
    [reader, mode, keyId, genesisHash],
  );

  useEffect(() => {
    if (!active || !selectedKey || !polkadotApi) return;
    const legs = settlement?.legs ?? [];
    const listLegs = pageLegs(rows);
    if (legs.length === 0 && listLegs.length === 0) {
      reader.reset(selectedKey.publicKey);
      return;
    }
    void reader.read(
      selectedKey.publicKey,
      {
        pageLegs: listLegs,
        settlementId: settlement?.settlementId ?? null,
        legs,
      },
      {
        executeWithKey: (operation) => executeWithKey({ operation }),
        getBounds,
        // Asset names and decimals are public: read from the chain.
        getAssetDetails,
      },
    );
  }, [
    active,
    selectedKey,
    polkadotApi,
    settlement,
    rows,
    reader,
    executeWithKey,
    getAssetDetails,
    getBounds,
  ]);

  const shown = active && current;
  const busy = shown && state === 'loading';
  const openId = settlement?.settlementId ?? null;
  const readings = useMemo<ReadonlyMap<number, LegReading>>(() => {
    if (!shown) return NONE;
    // Only the open transfer's legs: another transfer's never show against its leg IDs.
    if (walk && walk.settlementId === openId && walk.legs.size > 0) {
      const next = new Map<number, LegReading>();
      for (const [legId, d] of walk.legs) {
        if (!d.ok) {
          next.set(
            legId,
            d.unreadable
              ? { kind: 'unreadable' }
              : { kind: 'failed', message: d.message },
          );
          continue;
        }
        const asset = walk.assets.get(d.assetId) ?? null;
        next.set(legId, {
          kind: 'decrypted',
          role: readRoleOf(d.roles),
          asset: assetLabel(d.assetId, asset),
          amount: asset
            ? `${formatAmount(d.amount, asset.decimals)} ${asset.symbol}`.trim()
            : `${d.amount} (smallest unit)`,
          sender: d.sender,
          receiver: d.receiver,
        });
      }
      return next;
    }
    if (!busy) return NONE;
    return new Map(
      (settlement?.legs ?? []).map((l) => [
        l.legId,
        { kind: 'reading' } as LegReading,
      ]),
    );
  }, [shown, busy, walk, openId, settlement]);
  const roles = useMemo(
    () =>
      shown && walk ? rolesByTransfer(walk.pageLegs, walk.scan) : NO_ROLES,
    [shown, walk],
  );

  return { readings, roles, busy, error: shown ? error : null };
}
