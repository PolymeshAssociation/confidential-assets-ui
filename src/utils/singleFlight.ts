/**
 * One async run at a time, with its own abort signal: a `run` while another is running is
 * ignored (it resolves at once and `fn` is not called).
 *
 * `cancel()` aborts the running call; it stays busy until `fn` settles, so a new run can't
 * overlap it. `cancel({ release: true })` also frees the slot at once, for a reset that drops
 * the run: the old call's late end then frees nothing.
 */
export interface SingleFlight {
  run(fn: (signal: AbortSignal) => Promise<void>): Promise<void>;
  cancel(options?: { release?: boolean }): void;
  busy(): boolean;
}

export function createSingleFlight(): SingleFlight {
  let current: AbortController | null = null;
  return {
    async run(fn) {
      if (current) return;
      const abort = new AbortController();
      current = abort;
      try {
        await fn(abort.signal);
      } finally {
        if (current === abort) current = null;
      }
    },
    cancel(options) {
      current?.abort();
      if (options?.release) current = null;
    },
    busy: () => current !== null,
  };
}
