/**
 * Where a history walk (`walkAccountHistory`) finds the public updates that spent an account
 * state's upcoming nullifiers.
 *
 * Two sources implement it: the indexer (`indexerUpdateSource`, fast) and the chain's own events
 * (`chainUpdateSource` in `chainUpdateSource.ts`, slow, needs nothing but a node). Neither is
 * trusted: the walk checks every update's commitment against the chain's account leaf before it
 * applies it, and `applyObservedTransition` checks that the update leads to exactly that
 * commitment.
 *
 * The indexer source asks for whole 16-bit buckets of nullifiers (`fetchUpdatesByPrefixes`, the
 * first two bytes of each), never a nullifier, and never the account's key.
 *
 * This file loads the indexer's code. A chain-only caller imports its types only
 * (`import type`) and loads it on demand.
 */

import type { IndexedUpdate, IndexerClient } from '@/services/indexer';
import { fetchUpdatesByPrefixes } from '@/services/indexer';
import { prefixOf } from './accountHistory';

export interface UpdateSource {
  name: 'indexer' | 'chain';
  /**
   * The updates that spent these nullifiers, keyed by nullifier (0x + lowercase hex).
   * `afterLeafIndex`: only leaves above it can hold them (the tree is append-only).
   */
  lookup(
    nullifiers: readonly string[],
    ctx: { afterLeafIndex: bigint; signal?: AbortSignal },
  ): Promise<Map<string, IndexedUpdate>>;
}

/** The indexer, asked by prefix bucket (`fetchUpdatesByPrefixes`). */
export function indexerUpdateSource(client: IndexerClient): UpdateSource {
  return {
    name: 'indexer',
    lookup: (nullifiers, { signal }) =>
      fetchUpdatesByPrefixes(client, [...new Set(nullifiers.map(prefixOf))], {
        signal,
      }),
  };
}
