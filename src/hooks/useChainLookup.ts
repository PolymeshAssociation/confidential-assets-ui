/**
 * One chain read held as a `RoleLookup`: read when `key` (or the connection) changes and on
 * `retry`; a late answer to an older read is dropped. A failed read is `failed`, never an empty
 * value.
 */

import { useLatestRequest } from '@/hooks/useLatestRequest';
import { usePolymesh } from '@/hooks/usePolymesh';
import type { RoleLookup } from '@/types/lookup';
import type { ApiPromise } from '@polkadot/api';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface ChainLookupOptions<T> {
  /** A value known before reading: shown as `ready` while the read runs, not `loading`. */
  known?: T;
  /** Waits this long after `key` changes before reading. */
  debounceMs?: number;
  /** Called with each value read, whether or not a newer read has started. */
  onValue?: (value: T) => void;
}

/**
 * `read` null (or no connection): `idle`. `key` stands for what `read` reads: a new `read`
 * with the same `key` is not read again. `tag` names the read in the console warning.
 *
 * `latest` and `setLookup` are for a caller's own fresh read (a recheck) that must share the
 * tracker with the hook's reads.
 */
export function useChainLookup<T>(
  read: ((api: ApiPromise) => Promise<T>) | null,
  key: string,
  tag: string,
  options: ChainLookupOptions<T> = {},
): {
  lookup: RoleLookup<T>;
  retry: () => void;
  latest: ReturnType<typeof useLatestRequest>;
  setLookup: (lookup: RoleLookup<T>) => void;
} {
  const { polkadotApi } = usePolymesh();
  const [lookup, setLookup] = useState<RoleLookup<T>>(() =>
    options.known !== undefined
      ? { state: 'ready', value: options.known }
      : { state: 'idle' },
  );
  const [attempt, setAttempt] = useState(0);
  const latest = useLatestRequest();
  // The render's read and options, taken when the effect runs: `key` decides when.
  const current = useRef({ read, tag, options });
  current.current = { read, tag, options };
  const enabled = read !== null;

  useEffect(() => {
    const token = latest.begin();
    const { read, tag, options } = current.current;
    if (!polkadotApi || !read) {
      setLookup({ state: 'idle' });
      return;
    }
    setLookup(
      options.known !== undefined
        ? { state: 'ready', value: options.known }
        : { state: 'loading' },
    );
    const go = () => {
      read(polkadotApi).then(
        (value) => {
          options.onValue?.(value);
          if (latest.isCurrent(token)) setLookup({ state: 'ready', value });
        },
        (err: unknown) => {
          console.warn(`[${tag}] read failed:`, err);
          if (latest.isCurrent(token)) setLookup({ state: 'failed' });
        },
      );
    };
    if (options.debounceMs === undefined) {
      go();
      return;
    }
    const timer = setTimeout(go, options.debounceMs);
    return () => clearTimeout(timer);
  }, [polkadotApi, key, enabled, attempt, latest]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { lookup, retry, latest, setLookup };
}
