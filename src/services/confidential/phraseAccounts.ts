/**
 * The accounts of one recovery phrase.
 *
 * DART v1 derives each account of a phrase from its seed (`MasterSeed.fromMnemonic(mnemonic,
 * passphrase)`) at an index (`MasterSeed.deriveAccountKeys(account)`, path
 * `m/44'/595'/{account}'/0/0`). The index is a label: each account's keys are computed from the
 * seed and the path, so the public keys of two accounts say nothing of each other.
 *
 * This service never receives the phrase. It gets `derive`, a function that returns the public
 * keys of a list of indices (a closure over the phrase in the dialog, calling the worker's
 * `publicKeysFromMnemonic`), and lists the phrase's accounts against the keys stored in this
 * browser:
 *
 * - The phrase is proved first: it must give the source key's public keys at the source key's
 *   recorded index. A record's `account` is never trusted on its own to tell which phrase a key
 *   belongs to; stored keys are matched by their public keys, derived from the typed phrase.
 * - The gap rule: the listing runs from index 0 to the end of the `ACCOUNT_GAP` indices that
 *   start at the last index in use (stored here, or known to be registered): `ACCOUNT_GAP - 1`
 *   unused indices after it. Taking the lowest index not in use
 *   for a new account keeps every account within that reach, so another device finds them all
 *   again by counting up from 0.
 * - The chain is asked about keys that are not stored here only by `findRegisteredAccounts`,
 *   which the user starts: one `confidentialAssets.accountDid` read per key, in one call. The
 *   node operator sees which keys were asked about together.
 */

import { normalizeHexKey } from '@/utils/hex';
import type { PublicKeysHex } from '@/workers/dartProtocol';
import { MAX_ACCOUNT_INDEX } from '@/workers/dartProtocol';
import type { ApiPromise } from '@polkadot/api';
import { derivationPath } from './keyManager';

/**
 * The gap limit: the listing ends with the `ACCOUNT_GAP` indices that start at the last one in
 * use, so with `ACCOUNT_GAP - 1` unused indices after it.
 */
export const ACCOUNT_GAP = 20;
/** Most indices one call looks at by default. */
export const MAX_ACCOUNTS_LISTED = 200;

/** The public keys of `accounts`, in the order asked. */
export type DerivePublicKeys = (accounts: number[]) => Promise<PublicKeysHex[]>;

export interface PhraseAccountRow {
  account: number;
  /** `derivationPath(account)`. */
  path: string;
  publicKeys: PublicKeysHex;
  /** A usable key stored in this browser has these public keys: its name. */
  storedAs?: string;
  /** The stored record's `account` differs from this index (a wrong path in an imported file). */
  storedIndexDiffers?: boolean;
  /**
   * `accountDid`: the identity, or null when not registered. Absent when the chain was not
   * asked about this key.
   */
  registeredDid?: string | null;
}

/** The phrase (with its passphrase) does not give the source key at its recorded index. */
export class PhraseMismatchError extends Error {
  constructor() {
    super('The recovery phrase does not give this key at its account index.');
    this.name = 'PhraseMismatchError';
  }
}

export interface StoredKeyRef {
  name: string;
  accountPublicKey: string;
  account: number | null;
}

export interface ListPhraseAccountsParams {
  derive: DerivePublicKeys;
  /** The key "Add account" was started from. */
  source: {
    accountPublicKey: string;
    encryptionPublicKey: string;
    account: number;
  };
  /** Every usable key stored in this browser. */
  storedKeys: readonly StoredKeyRef[];
  /** Registration status already known, by account public key (any case, with or without 0x). */
  knownRegistrations?: ReadonlyMap<string, string | null>;
  /** Most indices to look at from 0 (default `MAX_ACCOUNTS_LISTED`); "Show more" raises it. */
  maxListed?: number;
}

export interface PhraseAccounts {
  /** In ascending order of `account`. Two runs when the source is far beyond the first. */
  rows: PhraseAccountRow[];
  /** The lowest listed index that is neither stored here nor known to be registered. */
  next: number;
  /** The search stopped at `maxListed` with accounts still in use near the end. */
  more: boolean;
}

/** True when the row's account is in use: stored here or known to be registered. */
export function isAccountUsed(row: PhraseAccountRow): boolean {
  return row.storedAs !== undefined || Boolean(row.registeredDid);
}

/**
 * The lowest listed index not in use. When every listed index is in use, the index after the
 * highest one (not a row: the dialog offers "Show more").
 */
export function nextAccount(rows: readonly PhraseAccountRow[]): number {
  const sorted = [...rows].sort((a, b) => a.account - b.account);
  const free = sorted.find((row) => !isAccountUsed(row));
  if (free) return free.account;
  return sorted.length === 0 ? 0 : sorted[sorted.length - 1].account + 1;
}

/**
 * The accounts of a phrase, from the phrase and this browser's storage alone: no chain read.
 *
 * @throws PhraseMismatchError when the phrase does not give the source key at its index;
 *   `derive`'s errors (DartWasmError `InvalidInput` for an invalid phrase) as they are
 */
export async function listPhraseAccounts(
  p: ListPhraseAccountsParams,
): Promise<PhraseAccounts> {
  const { derive, source } = p;
  const maxListed = Math.max(ACCOUNT_GAP, p.maxListed ?? MAX_ACCOUNTS_LISTED);

  const [sourceKeys] = await derive([source.account]);
  if (
    !sourceKeys ||
    normalizeHexKey(sourceKeys.accountPublicKey) !==
      normalizeHexKey(source.accountPublicKey) ||
    normalizeHexKey(sourceKeys.encryptionPublicKey) !==
      normalizeHexKey(source.encryptionPublicKey)
  ) {
    throw new PhraseMismatchError();
  }

  const stored = new Map<string, StoredKeyRef>();
  for (const key of p.storedKeys) {
    stored.set(normalizeHexKey(key.accountPublicKey), key);
  }
  const known = new Map<string, string | null>();
  for (const [key, did] of p.knownRegistrations ?? []) {
    known.set(normalizeHexKey(key), did);
  }

  const toRow = (account: number, publicKeys: PublicKeysHex) => {
    const accountKey = normalizeHexKey(publicKeys.accountPublicKey);
    const row: PhraseAccountRow = {
      account,
      path: derivationPath(account),
      publicKeys,
    };
    const storedKey = stored.get(accountKey);
    if (storedKey) {
      row.storedAs = storedKey.name;
      if (storedKey.account !== account) row.storedIndexDiffers = true;
    }
    if (known.has(accountKey)) row.registeredDid = known.get(accountKey);
    return row;
  };

  /**
   * One run from `start`: windows of `ACCOUNT_GAP` until the run ends `ACCOUNT_GAP` indices
   * after its last index in use, at most `limit` indices.
   */
  const scanRun = async (
    start: number,
    limit: number,
  ): Promise<{ rows: PhraseAccountRow[]; more: boolean }> => {
    const ceiling = Math.min(start + limit, MAX_ACCOUNT_INDEX + 1);
    const rows: PhraseAccountRow[] = [];
    let end = Math.min(start + ACCOUNT_GAP, ceiling);
    let lastUsed: number | null = null;
    while (start + rows.length < end) {
      const from = start + rows.length;
      const to = Math.min(from + ACCOUNT_GAP, ceiling);
      const accounts = Array.from({ length: to - from }, (_, i) => from + i);
      const keys = await derive(accounts);
      accounts.forEach((account, i) => {
        const row = toRow(account, keys[i]);
        rows.push(row);
        if (isAccountUsed(row)) lastUsed = account;
      });
      if (lastUsed !== null) {
        end = Math.min(Math.max(end, lastUsed + ACCOUNT_GAP), ceiling);
      }
    }
    const wanted = lastUsed === null ? 0 : lastUsed + ACCOUNT_GAP;
    return {
      rows: rows.slice(0, end - start),
      more: wanted > ceiling && ceiling <= MAX_ACCOUNT_INDEX,
    };
  };

  const first = await scanRun(0, maxListed);
  let rows = first.rows;
  const firstEnd = rows.length;
  if (source.account >= firstEnd) {
    // A key made by hand at a far index: list the window that starts at it too.
    const second = await scanRun(
      source.account,
      Math.max(ACCOUNT_GAP, maxListed - firstEnd),
    );
    rows = [...rows, ...second.rows];
  }
  return { rows, next: nextAccount(rows), more: first.more };
}

/**
 * Asks the chain, at the finalized head, which of `rows` that are not stored here (and were
 * not asked about before) are registered: one `confidentialAssets.accountDid.multi` call.
 * Returns every row, those asked about with `registeredDid` set.
 *
 * @throws When the read fails: a failed read is never reported as "not registered".
 */
export async function findRegisteredAccounts(p: {
  rows: readonly PhraseAccountRow[];
  polkadotApi: ApiPromise;
}): Promise<PhraseAccountRow[]> {
  const asked = p.rows.filter(isUnasked);
  if (asked.length === 0) return [...p.rows];
  const head = await p.polkadotApi.rpc.chain.getFinalizedHead();
  const apiAt = await p.polkadotApi.at(head);
  const results = await apiAt.query.confidentialAssets.accountDid.multi(
    asked.map((row) => row.publicKeys.accountPublicKey),
  );
  if (results.length !== asked.length) {
    throw new Error('The chain answered for a different number of accounts.');
  }
  const found = new Map<number, string | null>();
  asked.forEach((row, i) => {
    const result = results[i];
    found.set(
      row.account,
      result.isNone || result.isEmpty ? null : result.unwrap().toString(),
    );
  });
  return p.rows.map((row) =>
    found.has(row.account)
      ? { ...row, registeredDid: found.get(row.account) }
      : row,
  );
}

/** A row the chain lookup would ask about: not stored here, not asked before. */
export function isUnasked(row: PhraseAccountRow): boolean {
  return row.storedAs === undefined && row.registeredDid === undefined;
}
