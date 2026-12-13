/**
 * The localStorage access every store uses: read and parse a record, write one, list or remove
 * records by key prefix. Key strings are built in `keys.ts`.
 *
 * Parsers take the stored text: each store's parser gives its own warning for text that is not
 * JSON and for a malformed record, and returns `null` for both.
 */

import { accountScopedKey } from './keys';

/** True for the browser's "storage is full" error (any of the names and codes browsers use). */
export function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const { name, code } = err as { name?: unknown; code?: unknown };
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014
  );
}

/** The text stored under `key`, or `null` (none, or storage can't be read). */
export function readText(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * The record under `key`, parsed; `null` when there is none (or it is empty), when `parse`
 * refuses it, or when storage can't be read.
 */
export function readJson<T>(
  key: string,
  parse: (json: string) => T | null,
): T | null {
  try {
    const stored = localStorage.getItem(key);
    return stored ? parse(stored) : null;
  } catch {
    return null;
  }
}

export interface WriteOptions {
  /**
   * On a failed write: `throw` logs it and throws `Failed to save <what>. Storage may be full.`;
   * `warn` logs `Could not save the <what>:` and returns (the record is only a cache or a hint).
   */
  onFull: 'throw' | 'warn';
  /** What the record is, for the messages: e.g. `settlement record`. */
  what: string;
}

/** A failed write: warn and go on, or log and throw, as `opts.onFull` says. */
function writeFailed(opts: WriteOptions, error: unknown): void {
  if (opts.onFull === 'warn') {
    console.warn(`Could not save the ${opts.what}:`, error);
    return;
  }
  console.error(`Failed to save ${opts.what}:`, error);
  throw new Error(`Failed to save ${opts.what}. Storage may be full.`);
}

/** Writes `text` under `key`. A failed write throws or warns as `opts.onFull` says. */
export function writeText(key: string, text: string, opts: WriteOptions): void {
  try {
    localStorage.setItem(key, text);
  } catch (error) {
    writeFailed(opts, error);
  }
}

/**
 * `JSON.stringify(value)` under `key`. A failed write (or a value `JSON.stringify` refuses)
 * throws or warns as `opts.onFull` says.
 */
export function writeJson(
  key: string,
  value: unknown,
  opts: WriteOptions,
): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    writeFailed(opts, error);
  }
}

/**
 * The keys that start with `prefix` and that `match` accepts: a function, or a suffix the key
 * must end with.
 */
function keysWith(
  prefix: string,
  match?: string | ((key: string) => boolean),
): string[] {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (
      key?.startsWith(prefix) &&
      (match === undefined ||
        (typeof match === 'string' ? key.endsWith(match) : match(key)))
    ) {
      keys.push(key);
    }
  }
  return keys;
}

/**
 * Removes every key that starts with `prefix` and that `match` accepts (a function, or a suffix
 * the key must end with), when given.
 * @returns how many were removed
 */
export function removeByPrefix(
  prefix: string,
  match?: string | ((key: string) => boolean),
): number {
  const keys = keysWith(prefix, match);
  for (const key of keys) localStorage.removeItem(key);
  return keys.length;
}

/**
 * Every record whose key starts with `prefix`, parsed, in storage order. Empty values and
 * records `parse` refuses are skipped, so one bad entry can't hide the others.
 * @throws a storage error (the caller decides what a failed listing means)
 */
export function listByPrefix<T>(
  prefix: string,
  parse: (json: string, key: string) => T | null,
): { key: string; value: T }[] {
  const out: { key: string; value: T }[] = [];
  for (const key of keysWith(prefix)) {
    const stored = localStorage.getItem(key);
    const value = stored ? parse(stored, key) : null;
    if (value !== null) out.push({ key, value });
  }
  return out;
}

/** A record per network and account, under `<prefix><genesis>_<account>`. */
export interface AccountScopedStore<T> {
  key(genesisHash: string, accountPublicKey: string): string;
  /** The record, or `null` (none, malformed, or storage unreadable). */
  load(genesisHash: string, accountPublicKey: string): T | null;
  /** Saves `value` as JSON; a failed write only warns. */
  save(genesisHash: string, accountPublicKey: string, value: T): void;
  /**
   * Removes the account's record on every network (key deletion).
   * @returns how many were removed
   */
  deleteForAccount(accountPublicKey: string): number;
}

export function accountScopedStore<T>(opts: {
  prefix: string;
  parse: (json: string) => T | null;
  /** For the warning on a failed write: `Could not save the <what>:`. */
  what: string;
}): AccountScopedStore<T> {
  const { prefix, parse, what } = opts;
  const key = (genesisHash: string, accountPublicKey: string) =>
    accountScopedKey(prefix, genesisHash, accountPublicKey);
  return {
    key,
    load: (genesisHash, accountPublicKey) =>
      readJson(key(genesisHash, accountPublicKey), parse),
    save: (genesisHash, accountPublicKey, value) =>
      writeJson(key(genesisHash, accountPublicKey), value, {
        onFull: 'warn',
        what,
      }),
    deleteForAccount: (accountPublicKey) =>
      removeByPrefix(prefix, `_${accountPublicKey}`),
  };
}
