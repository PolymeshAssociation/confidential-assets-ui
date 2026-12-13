import {
  heldStateLocks,
  stateLockKey,
  subscribeStateLocks,
} from '@/services/confidential/stateLock';
import { useCallback, useSyncExternalStore } from 'react';

/**
 * Re-renders when an action takes or releases an account state lock (`withStateLock`), and
 * returns `isLocked(accountPublicKey, assetId)`: true while an action is using that state.
 */
export function useStateLocks(): (
  accountPublicKey: string | undefined,
  assetId: string | undefined,
) => boolean {
  const held = useSyncExternalStore(subscribeStateLocks, heldStateLocks);
  return useCallback(
    (accountPublicKey, assetId) =>
      !!accountPublicKey &&
      assetId !== undefined &&
      held.has(stateLockKey(accountPublicKey, assetId)),
    [held],
  );
}
