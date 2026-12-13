/**
 * The public records of this session's transactions (`ChainRecord`), in memory only. Never
 * written to `localStorage` or `sessionStorage`: a saved list would be a per-browser list of
 * this user's nullifiers. The indexer holds the public rows for anything older.
 */

import type { ChainRecord } from '@/services/confidential/chainRecord';

/** Most records kept; the oldest is dropped first. */
export const MAX_CHAIN_RECORDS = 100;

/** Where a record shows: a leg, a transfer, an account's asset, an asset, an account. */
export type ChainRecordScope =
  | { settlementId: string; legId: number }
  | { settlementId: string }
  | { accountPublicKey: string; assetId: string }
  | { assetId: string }
  | { accountPublicKey: string };

export interface StoredChainRecord {
  /** Unique in the store, increasing. */
  id: number;
  /** When it was remembered (ms since the epoch). */
  at: number;
  record: ChainRecord;
}

/** The key of a scope (hex compared in lower case). */
export function scopeKey(scope: ChainRecordScope): string {
  const lower = (v: string) => v.toLowerCase();
  if ('settlementId' in scope) {
    return 'legId' in scope
      ? `leg:${lower(scope.settlementId)}:${scope.legId}`
      : `settlement:${lower(scope.settlementId)}`;
  }
  if ('accountPublicKey' in scope) {
    return 'assetId' in scope
      ? `accountAsset:${lower(scope.accountPublicKey)}:${scope.assetId}`
      : `account:${lower(scope.accountPublicKey)}`;
  }
  return `asset:${scope.assetId}`;
}

export interface ChainRecordStore {
  /** Keeps `record` under each of `scopes`. */
  remember(record: ChainRecord, scopes: ChainRecordScope[]): void;
  /** The records of `scope`, newest first. The same array until the store changes. */
  recordsFor(scope: ChainRecordScope): readonly StoredChainRecord[];
  clear(): void;
  /** For `useSyncExternalStore`. */
  subscribe(listener: () => void): () => void;
}

export function createChainRecordStore(
  now: () => number = Date.now,
): ChainRecordStore {
  let entries: { stored: StoredChainRecord; keys: Set<string> }[] = [];
  let nextId = 1;
  let cache = new Map<string, readonly StoredChainRecord[]>();
  const listeners = new Set<() => void>();
  const changed = () => {
    cache = new Map();
    for (const l of listeners) l();
  };
  return {
    remember(record, scopes) {
      entries.push({
        stored: { id: nextId++, at: now(), record },
        keys: new Set(scopes.map(scopeKey)),
      });
      if (entries.length > MAX_CHAIN_RECORDS) {
        entries = entries.slice(entries.length - MAX_CHAIN_RECORDS);
      }
      changed();
    },
    recordsFor(scope) {
      const key = scopeKey(scope);
      let list = cache.get(key);
      if (!list) {
        list = entries
          .filter((e) => e.keys.has(key))
          .map((e) => e.stored)
          .reverse();
        cache.set(key, list);
      }
      return list;
    },
    clear() {
      if (entries.length === 0) return;
      entries = [];
      changed();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
