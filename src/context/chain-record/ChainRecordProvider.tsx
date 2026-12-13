import { usePolymesh } from '@/hooks/usePolymesh';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { ChainRecordContext } from './ChainRecordContext';
import { createChainRecordStore } from './chainRecordStore';

/**
 * Holds the public records of this session's transactions, in memory. Cleared when the
 * connected network (genesis hash) changes.
 */
export function ChainRecordProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => createChainRecordStore());
  const { genesisHash } = usePolymesh();
  useEffect(() => {
    store.clear();
  }, [store, genesisHash]);
  return (
    <ChainRecordContext.Provider value={store}>
      {children}
    </ChainRecordContext.Provider>
  );
}
