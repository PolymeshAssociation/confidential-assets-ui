/**
 * One page of the network's confidential assets from the indexer, searched by name, symbol or
 * asset ID. The search is debounced; pages are kept in memory for 30 s; a new request aborts
 * the one before it. An indexer failure is an `error`, never an empty list.
 */

import { useIndexer } from '@/hooks/useIndexer';
import type { IndexedAsset } from '@/services/indexer';
import { fetchAssets, isTransportFailure } from '@/services/indexer';
import { getErrorMessage } from '@/utils/error';
import { useCallback, useEffect, useRef, useState } from 'react';

export const ASSET_PAGE_SIZE = 25;
const CACHE_MS = 30_000;
const DEBOUNCE_MS = 300;

interface CacheEntry {
  at: number;
  rows: IndexedAsset[];
  totalCount: number;
}

export function useIndexerAssets({
  search,
  page,
}: {
  search: string;
  /** 1-based. */
  page: number;
}): {
  rows: IndexedAsset[];
  totalCount: number;
  loading: boolean;
  error: string | null;
  reload: () => void;
} {
  const { client, refresh } = useIndexer();
  const [debounced, setDebounced] = useState(search.trim());
  const [rows, setRows] = useState<IndexedAsset[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const cache = useRef(new Map<string, CacheEntry>());

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!client) return;
    const key = `${debounced}|${page}`;
    const hit = cache.current.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) {
      setRows(hit.rows);
      setTotalCount(hit.totalCount);
      setError(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchAssets(client, {
      search: debounced,
      first: ASSET_PAGE_SIZE,
      offset: (page - 1) * ASSET_PAGE_SIZE,
      signal: controller.signal,
    }).then(
      (result) => {
        if (controller.signal.aborted) return;
        cache.current.set(key, { at: Date.now(), ...result });
        setRows(result.rows);
        setTotalCount(result.totalCount);
        setLoading(false);
      },
      (e: unknown) => {
        if (controller.signal.aborted) return;
        console.warn('[Indexer] asset list failed:', e);
        setError(getErrorMessage(e));
        setLoading(false);
        if (isTransportFailure(e)) void refresh();
      },
    );
    return () => controller.abort();
  }, [client, debounced, page, attempt, refresh]);

  const reload = useCallback(() => {
    cache.current.clear();
    setAttempt((n) => n + 1);
  }, []);

  return { rows, totalCount, loading, error, reload };
}
