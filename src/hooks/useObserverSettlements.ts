/**
 * One page of the network's transfers from the indexer, newest first, for the observer view:
 * public data only, the same request for every visitor. A new request aborts the one before
 * it. An indexer failure is an `error`, never an empty list.
 */

import { useIndexer } from '@/hooks/useIndexer';
import { useLatestRequest } from '@/hooks/useLatestRequest';
import type {
  IndexedSettlementRow,
  IndexedSettlementStatus,
} from '@/services/indexer';
import {
  fetchSettlementCounts,
  fetchSettlements,
  isTransportFailure,
} from '@/services/indexer';
import { getErrorMessage } from '@/utils/error';
import { useCallback, useEffect, useState } from 'react';

export const OBSERVER_PAGE_SIZE = 25;

export function useObserverSettlements({
  status,
  page,
}: {
  status: IndexedSettlementStatus | null;
  /** 1-based. */
  page: number;
}): {
  rows: IndexedSettlementRow[];
  totalCount: number;
  counts: Record<IndexedSettlementStatus, number> | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
} {
  const { client, refresh } = useIndexer();
  const [rows, setRows] = useState<IndexedSettlementRow[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [counts, setCounts] = useState<Record<
    IndexedSettlementStatus,
    number
  > | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const latest = useLatestRequest();

  useEffect(() => {
    if (!client) return;
    const controller = new AbortController();
    const token = latest.begin();
    setLoading(true);
    setError(null);
    Promise.all([
      fetchSettlements(client, {
        status: status ?? undefined,
        first: OBSERVER_PAGE_SIZE,
        offset: (page - 1) * OBSERVER_PAGE_SIZE,
        signal: controller.signal,
      }),
      fetchSettlementCounts(client, { signal: controller.signal }),
    ]).then(
      ([result, byStatus]) => {
        if (controller.signal.aborted || !latest.isCurrent(token)) return;
        setRows(result.rows);
        setTotalCount(result.totalCount);
        setCounts(byStatus);
        setLoading(false);
      },
      (e: unknown) => {
        if (controller.signal.aborted || !latest.isCurrent(token)) return;
        console.warn('[Indexer] transfer list failed:', e);
        setError(getErrorMessage(e));
        setLoading(false);
        if (isTransportFailure(e)) void refresh();
      },
    );
    return () => controller.abort();
  }, [client, status, page, attempt, refresh, latest]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { rows, totalCount, counts, loading, error, reload };
}
