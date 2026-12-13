/**
 * Indexer Provider
 *
 * Holds the indexer client (from VITE_SUBQUERY_URL) and checks, while the tab is visible, that
 * the indexer follows the connected chain, runs a polymesh-subquery version the app supports,
 * and how far it is behind the finalized head. The features that use the indexer read the
 * client from here, and only get one while the check says `ready`.
 *
 * Nothing about balances or transfers depends on this provider: with no indexer, or a broken
 * one, they work as before.
 */

import { SUBQUERY_URL_RAW } from '@/config/env';
import { useBlockTimeMs } from '@/hooks/useBlockTimeMs';
import { useLatestRequest } from '@/hooks/useLatestRequest';
import { usePolymesh } from '@/hooks/usePolymesh';
import { readFinalizedBlock } from '@/services/confidential/finalizedBlock';
import {
  createIndexerClient,
  decideIndexerSupport,
  indexerLag,
  isIndexerError,
  readIndexerInfo,
  resolveIndexerUrl,
} from '@/services/indexer';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { IndexerContextValue, IndexerStatusView } from './IndexerContext';
import { IndexerContext } from './IndexerContext';

/** How often a reachable or unreachable indexer is checked again. */
const INDEXER_CHECK_MS = 30_000;
/** How often an unsupported indexer is checked again (an upgrade is rare). */
const INDEXER_UNSUPPORTED_CHECK_MS = 5 * 60_000;

const INDEXER_URL = resolveIndexerUrl(SUBQUERY_URL_RAW);

export function IndexerProvider({ children }: { children: ReactNode }) {
  const { polkadotApi, genesisHash, isConnected } = usePolymesh();
  const blockTimeMs = useBlockTimeMs();
  const client = useMemo(
    () => (INDEXER_URL ? createIndexerClient({ url: INDEXER_URL }) : null),
    [],
  );
  const [status, setStatus] = useState<IndexerStatusView>(
    client ? { state: 'checking' } : { state: 'not-configured' },
  );
  const latest = useLatestRequest();
  const lastOkAt = useRef<number | null>(null);
  const nextCheckAt = useRef(0);

  const check = useCallback(async () => {
    if (!client || !polkadotApi || !genesisHash || !isConnected) return;
    const token = latest.begin();
    let next: IndexerStatusView;
    try {
      const [info, finalized] = await Promise.all([
        readIndexerInfo(client),
        readFinalizedBlock(polkadotApi),
      ]);
      const support = decideIndexerSupport(info, genesisHash);
      if (!support.supported) {
        next = {
          state: 'unsupported',
          reason: support.reason,
          ...(support.version !== undefined
            ? { version: support.version }
            : {}),
        };
      } else {
        const lag = indexerLag({
          lastProcessedHeight: info.lastProcessedHeight,
          finalizedNumber: finalized.number,
          blockTimeMs,
        });
        const level =
          info.indexerHealthy === false && lag.level === 'synced'
            ? 'behind'
            : lag.level;
        lastOkAt.current = Date.now();
        next = {
          state: 'ready',
          version: support.version,
          lastProcessedHeight: info.lastProcessedHeight,
          finalizedNumber: finalized.number,
          blocksBehind: lag.blocksBehind,
          approxMs: lag.approxMs,
          level,
          checkedAt: Date.now(),
        };
      }
    } catch (e) {
      // An error from the detection request means the indexer can't be used; nothing more is
      // assumed (a disabled introspection looks the same as a GraphQL error).
      console.warn('[Indexer] status check failed:', e);
      next = {
        state: 'unreachable',
        code: isIndexerError(e) ? e.code : 'Unreachable',
        lastOkAt: lastOkAt.current,
      };
    }
    if (!latest.isCurrent(token)) return;
    nextCheckAt.current =
      Date.now() +
      (next.state === 'unsupported'
        ? INDEXER_UNSUPPORTED_CHECK_MS
        : INDEXER_CHECK_MS);
    setStatus(next);
  }, [client, polkadotApi, genesisHash, isConnected, blockTimeMs, latest]);

  // A check when the chain connects (or the network changes), then on a timer while visible.
  useEffect(() => {
    if (!client) return;
    if (!polkadotApi || !genesisHash || !isConnected) {
      latest.invalidate();
      setStatus({ state: 'checking' });
      return;
    }
    setStatus({ state: 'checking' });
    nextCheckAt.current = 0;
    void check();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (Date.now() >= nextCheckAt.current) void check();
    }, 5_000);
    return () => {
      clearInterval(timer);
      latest.invalidate();
    };
  }, [client, polkadotApi, genesisHash, isConnected, check, latest]);

  const value = useMemo<IndexerContextValue>(
    () => ({
      client: status.state === 'ready' ? client : null,
      status,
      lastProcessedHeight:
        status.state === 'ready' ? status.lastProcessedHeight : null,
      refresh: check,
    }),
    [client, status, check],
  );

  return (
    <IndexerContext.Provider value={value}>{children}</IndexerContext.Provider>
  );
}
