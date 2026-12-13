import { dartWorker } from '@/services/confidential/dartWorkerClient';
import { useSyncExternalStore } from 'react';

/** The account whose keys the worker holds; null while locked (or after a worker crash). */
export function useUnlockedAccount(): string | null {
  return useSyncExternalStore(
    dartWorker.subscribe,
    dartWorker.unlockedAccount,
    dartWorker.unlockedAccount,
  );
}
