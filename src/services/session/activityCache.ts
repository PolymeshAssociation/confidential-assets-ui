/**
 * The in-memory cache of decrypted activity (amounts, balances, counterparties), per network,
 * account and asset. Never written to localStorage or sessionStorage.
 *
 * It follows the worker, not a mounted component: a listener registered when the module loads
 * drops everything as soon as the cached account is no longer the unlocked one (a lock, a crash,
 * another key unlocked), whether or not any Activity section is on screen. Entries are kept only
 * while their account is unlocked: `set` refuses one otherwise (a walk that finished after a
 * one-operation unlock, or after a lock, is shown once and not kept), and `get` gives nothing
 * while the account is locked.
 */

/** The owner of a cache's entries: one account on one network (`genesis:account`). */
export function ownerKey(genesisHash: string, account: string): string {
  return `${genesisHash}:${account}`;
}

export interface UnlockSource {
  subscribe(listener: () => void): () => void;
  unlockedAccount(): string | null;
}

export interface ActivityCache<T> {
  /** The entry for `key`, if `account` (its owner) is the unlocked account. */
  get(owner: string, account: string, key: string): T | undefined;
  /** Keeps `value` if `account` is unlocked now; false when refused. */
  set(owner: string, account: string, key: string, value: T): boolean;
  /** Drops everything that is not `owner`'s (`genesis:account`). */
  keepFor(owner: string | null): void;
  clear(): void;
  readonly size: number;
}

export function createActivityCache<T>(source: UnlockSource): ActivityCache<T> {
  const entries = new Map<string, T>();
  let owner: string | null = null;
  let ownerAccount: string | null = null;

  const clear = () => {
    entries.clear();
    owner = null;
    ownerAccount = null;
  };
  const unlocked = (account: string) => source.unlockedAccount() === account;

  source.subscribe(() => {
    if (ownerAccount !== null && !unlocked(ownerAccount)) clear();
  });

  return {
    get(forOwner, account, key) {
      if (forOwner !== owner || !unlocked(account)) return undefined;
      return entries.get(key);
    },
    set(forOwner, account, key, value) {
      if (!unlocked(account)) return false;
      if (forOwner !== owner) {
        entries.clear();
        owner = forOwner;
      }
      ownerAccount = account;
      entries.set(key, value);
      return true;
    },
    keepFor(forOwner) {
      if (forOwner !== owner) clear();
    },
    clear,
    get size() {
      return entries.size;
    },
  };
}
