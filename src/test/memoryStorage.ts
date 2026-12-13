/**
 * An in-memory `localStorage` for unit tests.
 */

import { vi } from 'vitest';

/** A new, empty in-memory `Storage`. Values are stored as strings, as the browser's are. */
export function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
  };
}

/**
 * Replaces the global `localStorage` with a new in-memory one and returns it. Undo with
 * `vi.unstubAllGlobals()`.
 */
export function stubLocalStorage(): Storage {
  const storage = memoryStorage();
  vi.stubGlobal('localStorage', storage);
  return storage;
}
