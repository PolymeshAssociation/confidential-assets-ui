import type {
  ChainRecordScope,
  ChainRecordStore,
  StoredChainRecord,
} from '@/context/chain-record';
import { ChainRecordContext } from '@/context/chain-record';
import { useCallback, useContext, useSyncExternalStore } from 'react';

const NONE: readonly StoredChainRecord[] = [];
const noop = () => () => {};

/** The session store of public records, or null outside `ChainRecordProvider`. */
export function useChainRecordStore(): ChainRecordStore | null {
  return useContext(ChainRecordContext);
}

/** This session's records of `scope`, newest first (none without a scope or a provider). */
export function useChainRecords(
  scope: ChainRecordScope | null,
): readonly StoredChainRecord[] {
  const store = useContext(ChainRecordContext);
  const key = scope ? JSON.stringify(scope) : null;
  const getSnapshot = useCallback(
    () => (store && key ? store.recordsFor(JSON.parse(key)) : NONE),
    [store, key],
  );
  return useSyncExternalStore(store ? store.subscribe : noop, getSnapshot);
}
