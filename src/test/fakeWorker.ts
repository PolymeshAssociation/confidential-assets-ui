/**
 * A fake of the worker's unlock state (`UnlockSource`), for the stores that follow it.
 */

/**
 * An `UnlockSource` whose unlocked account starts as `initial`; `set` changes it and tells
 * the subscribers.
 */
export function fakeUnlockSource(initial: string | null = null) {
  let account = initial;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    unlockedAccount: () => account,
    set(next: string | null) {
      account = next;
      listeners.forEach((l) => l());
    },
  };
}

/**
 * A fake `executeWithKey` over a `fakeUnlockSource`: unlocks `account()` with no prompt, runs
 * the operation, and locks again when it ends unless `keepUnlocked()`, as an unlock without
 * keep-unlocked does.
 */
export function fakeExecuteWithKey(
  worker: ReturnType<typeof fakeUnlockSource>,
  options: {
    account: () => string | null;
    keepUnlocked: () => boolean;
  },
) {
  return async <T>({
    operation,
  }: {
    operation: (dart: never) => Promise<T> | T;
  }): Promise<T> => {
    const account = options.account();
    if (worker.unlockedAccount() !== account) worker.set(account);
    try {
      return await operation({} as never);
    } finally {
      if (!options.keepUnlocked()) worker.set(null);
    }
  };
}
