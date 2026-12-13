/**
 * One transfer as anyone can read it: from the chain while the chain still stores its legs
 * (the source of truth), otherwise from the indexer, which keeps a finished transfer's
 * encrypted legs. Needs no wallet and no key.
 */

import type { ObserverSettlement } from '@/components/observer/observerView';
import {
  fromChainDetails,
  fromIndexerSettlement,
  prunedWithoutIndexer,
} from '@/components/observer/observerView';
import { useIndexer } from '@/hooks/useIndexer';
import { useLatestRequest } from '@/hooks/useLatestRequest';
import { useSettlement } from '@/hooks/useSettlement';
import { fetchSettlementLegs } from '@/services/indexer';
import { getErrorMessage } from '@/utils/error';
import { useCallback, useEffect, useState } from 'react';

export function useObserverSettlement(settlementId: string | null): {
  settlement: ObserverSettlement | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
} {
  const { querySettlementDetails } = useSettlement();
  const { client, lastProcessedHeight: indexerBlock } = useIndexer();
  const [settlement, setSettlement] = useState<ObserverSettlement | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const latest = useLatestRequest();

  useEffect(() => {
    if (!settlementId) {
      latest.invalidate();
      setSettlement(null);
      setError(null);
      return;
    }
    const token = latest.begin();
    setLoading(true);
    setError(null);
    (async (): Promise<ObserverSettlement> => {
      const details = await querySettlementDetails(settlementId);
      if (details.legIds.length > 0) return fromChainDetails(details);
      // The chain pruned the legs (a finished transfer): the indexer keeps them.
      if (client) {
        const indexed = await fetchSettlementLegs(client, settlementId);
        if (indexed) return fromIndexerSettlement(indexed, indexerBlock);
      }
      return prunedWithoutIndexer(settlementId, details.status);
    })().then(
      (s) => {
        if (!latest.isCurrent(token)) return;
        setSettlement(s);
        setLoading(false);
      },
      (e: unknown) => {
        if (!latest.isCurrent(token)) return;
        setSettlement(null);
        setError(getErrorMessage(e));
        setLoading(false);
      },
    );
    // indexerBlock is read when the transfer is loaded, not a reason to load it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settlementId, querySettlementDetails, client, attempt, latest]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { settlement, loading, error, reload };
}
