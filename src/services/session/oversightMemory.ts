/**
 * The console's decrypted legs, in memory only, per network and account: the open scan
 * (`openOversightMemory`, under `OPEN_KEY`) and the finished transfers
 * (`finishedOversightMemory`, under `FINISHED_KEY`). Never written to localStorage or
 * sessionStorage.
 *
 * Each follows the worker, not a mounted component (`activityCache.ts`): a listener registered
 * when the module loads drops everything as soon as the account is no longer the unlocked one
 * (a lock, a crash, another key unlocked), whether or not the console is on screen. A result
 * that arrives after a lock is refused.
 */

import { dartWorker } from '@/services/confidential/dartWorkerClient';
import type {
  FinishedScanResult,
  OversightScanResult,
} from '@/services/confidential/oversightScan';
import type { UnlockSource } from './activityCache';
import { createActivityCache } from './activityCache';

export const OPEN_KEY = 'open';
export const FINISHED_KEY = 'finished';

export function createOversightMemory<T>(source: UnlockSource) {
  return createActivityCache<T>(source);
}

/** The open scan's result, bound to the DART worker. */
export const openOversightMemory =
  createOversightMemory<OversightScanResult>(dartWorker);

/** The finished-transfers scan's result, bound to the DART worker. */
export const finishedOversightMemory =
  createOversightMemory<FinishedScanResult>(dartWorker);
