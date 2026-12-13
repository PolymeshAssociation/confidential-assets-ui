/**
 * Keeps two tabs from running the demo's script at once: a Web Lock (`ca-demo-run`,
 * `ifAvailable`), or where `navigator.locks` is missing a `localStorage` flag with a heartbeat.
 */

export const RUN_LOCK_NAME = 'ca-demo-run';
const FLAG_KEY = 'polymesh_demo_run_lock';
const HEARTBEAT_MS = 10_000;
const STALE_MS = 30_000;

/** Thrown when another tab holds the lock: nothing was run. */
export class DemoBusyError extends Error {
  readonly code = 'DemoBusy';
  constructor() {
    super('The demo is running in another tab.');
    this.name = 'DemoBusyError';
  }
}

interface FlagStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The localStorage fallback. Exported for its test. */
export async function withFlagLock<T>(
  storage: FlagStorage,
  run: () => Promise<T>,
  now: () => number = Date.now,
): Promise<T> {
  const owner = `${now()}-${Math.random().toString(36).slice(2)}`;
  const held = storage.getItem(FLAG_KEY);
  if (held) {
    const [, at] = held.split('@');
    if (now() - Number(at) < STALE_MS) throw new DemoBusyError();
  }
  const beat = () => storage.setItem(FLAG_KEY, `${owner}@${now()}`);
  beat();
  const timer = setInterval(beat, HEARTBEAT_MS);
  try {
    return await run();
  } finally {
    clearInterval(timer);
    if (storage.getItem(FLAG_KEY)?.startsWith(`${owner}@`)) {
      storage.removeItem(FLAG_KEY);
    }
  }
}

/** Runs `run` holding the demo's lock. @throws DemoBusyError when another tab holds it */
export async function withRunLock<T>(run: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks) return withFlagLock(localStorage, run);
  let ran = false;
  let result: T | undefined;
  await locks.request(RUN_LOCK_NAME, { ifAvailable: true }, async (lock) => {
    if (!lock) return;
    ran = true;
    result = await run();
  });
  if (!ran) throw new DemoBusyError();
  return result as T;
}
