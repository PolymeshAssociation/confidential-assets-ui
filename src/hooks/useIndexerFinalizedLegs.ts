/**
 * A finalized transfer's legs, which the chain has removed, decrypted from the indexer's copy
 * (`fetchSettlementLegs`). The request names one settlement, so the indexer learns this browser
 * is interested in it.
 *
 * The reading and what is shown are `createFinalizedLegsReader`'s (services/session): a lock or
 * another key clears the legs, as in every other decrypting view. The values live in memory only.
 */

import { useAsset } from '@/hooks/useAsset';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useIndexer } from '@/hooks/useIndexer';
import { useKeyHolderBounds } from '@/hooks/useKeyHolderBounds';
import { useResetScope } from '@/hooks/useResetScope';
import { dartWorker } from '@/services/confidential/dartWorkerClient';
import { fetchSettlementLegs } from '@/services/indexer';
import type {
  FinalizedLegResult,
  FinalizedLegsDeps,
} from '@/services/session/finalizedLegsReader';
import { createFinalizedLegsReader } from '@/services/session/finalizedLegsReader';
import { useState, useSyncExternalStore } from 'react';

export type { FinalizedLegResult };

export function useIndexerFinalizedLegs(settlementId: string): {
  /** The legs read, or null before a read (and after a lock or a key change). */
  legs: FinalizedLegResult[] | null;
  busy: boolean;
  error: string | null;
  decrypt: () => Promise<void>;
  /** Reads one over-the-limit leg again, without an amount limit. */
  readUnbounded: (legId: number, encryptedHex: string) => Promise<void>;
} {
  const { client } = useIndexer();
  const { selectedKey, executeWithKey } = useConfidentialKey();
  const { ensureAssetDetails } = useAsset();
  const { getBounds } = useKeyHolderBounds();
  const account = selectedKey?.publicKey ?? null;
  const [reader] = useState(() => createFinalizedLegsReader(dartWorker));
  const { walk, state, error } = useSyncExternalStore(
    reader.subscribe,
    reader.getSnapshot,
    reader.getSnapshot,
  );

  // Another key (or another transfer): the legs read with the earlier one go, and none of
  // them render before that.
  const current = useResetScope(
    () => reader.reset(account),
    [reader, account, settlementId],
  );

  const deps = (): FinalizedLegsDeps | null =>
    client
      ? {
          fetchLegs: async () =>
            (await fetchSettlementLegs(client, settlementId))?.legs ?? null,
          executeWithKey: (operation) => executeWithKey({ operation }),
          getBounds,
          loadAssets: ensureAssetDetails,
        }
      : null;

  const decrypt = async () => {
    const d = deps();
    if (d && account) await reader.decrypt(account, d);
  };

  const readUnbounded = async (legId: number, encryptedHex: string) => {
    const d = deps();
    if (d && account)
      await reader.readUnbounded(account, d, legId, encryptedHex);
  };

  return {
    legs: current ? walk : null,
    busy: current && state === 'loading',
    error: current ? error : null,
    decrypt,
    readUnbounded,
  };
}
