import { IndexerContext } from '@/context/indexer/IndexerContext';
import { useContext } from 'react';

/** The indexer client and its status. */
export function useIndexer() {
  const context = useContext(IndexerContext);
  if (!context) {
    throw new Error('useIndexer must be used within an IndexerProvider');
  }
  return context;
}
