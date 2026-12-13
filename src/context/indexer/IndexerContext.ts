/**
 * Indexer Context: the indexer client and what the last status check found.
 */

import type {
  IndexerClient,
  IndexerLagLevel,
  IndexerRefusal,
} from '@/services/indexer';
import { createContext } from 'react';

export type IndexerStatusView =
  | { state: 'not-configured' }
  | { state: 'checking' }
  | { state: 'unreachable'; code: string; lastOkAt: number | null }
  | { state: 'unsupported'; reason: IndexerRefusal; version?: string }
  | {
      state: 'ready';
      version: string;
      lastProcessedHeight: number;
      finalizedNumber: number;
      blocksBehind: number;
      approxMs: number;
      level: IndexerLagLevel;
      checkedAt: number;
    };

export interface IndexerContextValue {
  /** Set only while `status.state` is `ready`. */
  client: IndexerClient | null;
  status: IndexerStatusView;
  /** The block the indexer has processed, while `status.state` is `ready`; else null. */
  lastProcessedHeight: number | null;
  /** Runs the status check now. */
  refresh(): Promise<void>;
}

export const IndexerContext = createContext<IndexerContextValue | null>(null);
