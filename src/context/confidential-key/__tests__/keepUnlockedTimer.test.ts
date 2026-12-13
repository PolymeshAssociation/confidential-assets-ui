import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEYED_CALL_RETRY_MS, startLockTimer } from '../keepUnlockedTimer';

describe('startLockTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('locks when the time runs out, although an action is still waiting for a signature', () => {
    // An action at the wallet prompt holds no keyed call: nothing keeps the keys.
    const lock = vi.fn();
    startLockTimer({ delayMs: 600_000, keyedCallInFlight: () => false, lock });
    vi.advanceTimersByTime(599_999);
    expect(lock).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(lock).toHaveBeenCalledTimes(1);
  });

  it('waits for a keyed call in flight, then locks soon after it ends', () => {
    const lock = vi.fn();
    let inFlight = true;
    startLockTimer({ delayMs: 1_000, keyedCallInFlight: () => inFlight, lock });
    vi.advanceTimersByTime(1_000 + 5 * KEYED_CALL_RETRY_MS);
    expect(lock).not.toHaveBeenCalled();
    inFlight = false;
    vi.advanceTimersByTime(KEYED_CALL_RETRY_MS);
    expect(lock).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10 * KEYED_CALL_RETRY_MS);
    expect(lock).toHaveBeenCalledTimes(1);
  });

  it('does nothing once cancelled, also during the retries', () => {
    const lock = vi.fn();
    const cancel = startLockTimer({
      delayMs: 1_000,
      keyedCallInFlight: () => false,
      lock,
    });
    cancel();
    vi.advanceTimersByTime(5_000);
    expect(lock).not.toHaveBeenCalled();

    let inFlight = true;
    const cancelLater = startLockTimer({
      delayMs: 1_000,
      keyedCallInFlight: () => inFlight,
      lock,
    });
    vi.advanceTimersByTime(1_000 + KEYED_CALL_RETRY_MS);
    cancelLater();
    inFlight = false;
    vi.advanceTimersByTime(5 * KEYED_CALL_RETRY_MS);
    expect(lock).not.toHaveBeenCalled();
  });
});
