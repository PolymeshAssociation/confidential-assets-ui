/**
 * The decrypted legs a transfer's details show. What is shown is `createDecryptedLegsScreen`'s
 * (services/session): a lock or another key clears the legs, as in every other decrypting
 * view, and a one-operation unlock still shows its own read. The values live in memory only.
 */

import { useResetScope } from '@/hooks/useResetScope';
import { dartWorker } from '@/services/confidential/dartWorkerClient';
import type { DecryptedLegsScreen } from '@/services/session/decryptedLegsScreen';
import { createDecryptedLegsScreen } from '@/services/session/decryptedLegsScreen';
import { useState, useSyncExternalStore } from 'react';

const NO_LEGS: ReadonlyMap<number, never> = new Map<number, never>();

export function useDecryptedLegs<T>(
  /** The selected key's account; another one (or none) clears the legs. */
  account: string | null,
  /** Another transfer (or a reopened dialog) also clears them. */
  scope: unknown,
): {
  legs: ReadonlyMap<number, T>;
  /** A lock or another key unlocked cleared the legs: offer to decrypt again. */
  lockedOut: boolean;
  screen: DecryptedLegsScreen<T>;
} {
  const [screen] = useState(() => createDecryptedLegsScreen<T>(dartWorker));
  const { legs, lockedOut } = useSyncExternalStore(
    screen.subscribe,
    screen.getSnapshot,
    screen.getSnapshot,
  );

  // Until the reset for this key and transfer has run, the legs held are the earlier one's.
  const current = useResetScope(
    () => screen.reset(account),
    [screen, account, scope],
  );

  return {
    legs: current ? legs : NO_LEGS,
    lockedOut: current && lockedOut,
    screen,
  };
}
