/**
 * The keep-unlocked timer: locks the keys when it runs out, unless a keyed worker call is in
 * flight at that moment; then it checks again shortly after.
 *
 * It does not wait for whole actions. Once an action's proof is built its keys are no longer
 * needed: no service calls the worker after the wallet is asked to sign. An action left at an
 * unanswered signature prompt therefore no longer keeps the keys unlocked.
 */

/** How long to wait before checking again while a keyed call is in flight. */
export const KEYED_CALL_RETRY_MS = 1_000;

export interface LockTimerOptions {
  /** When to lock. */
  delayMs: number;
  /** True while the worker runs a call that uses the keys. */
  keyedCallInFlight: () => boolean;
  /** Locks the keys. */
  lock: () => void;
  retryMs?: number;
}

/** Starts the timer. Returns a function that cancels it. */
export function startLockTimer({
  delayMs,
  keyedCallInFlight,
  lock,
  retryMs = KEYED_CALL_RETRY_MS,
}: LockTimerOptions): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fire = () => {
    if (keyedCallInFlight()) {
      timer = setTimeout(fire, retryMs);
      return;
    }
    timer = undefined;
    lock();
  };
  timer = setTimeout(fire, delayMs);
  return () => clearTimeout(timer);
}
