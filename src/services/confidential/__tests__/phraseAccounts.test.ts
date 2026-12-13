import type { PublicKeysHex } from '@/workers/dartProtocol';
import type { ApiPromise } from '@polkadot/api';
import { describe, expect, it, vi } from 'vitest';
import type { PhraseAccountRow, StoredKeyRef } from '../phraseAccounts';
import {
  ACCOUNT_GAP,
  MAX_ACCOUNTS_LISTED,
  PhraseMismatchError,
  findRegisteredAccounts,
  listPhraseAccounts,
  nextAccount,
} from '../phraseAccounts';

const hex = (prefix: string, n: number): string =>
  '0x' + prefix + n.toString(16).padStart(64 - prefix.length, '0');

/** The fake phrase's keys at `account`. */
function keysAt(account: number): PublicKeysHex {
  return {
    accountPublicKey: hex('a', account),
    encryptionPublicKey: hex('e', account),
  };
}

function fakeDerive() {
  return vi.fn(async (accounts: number[]) => accounts.map(keysAt));
}

function source(account: number) {
  return { ...keysAt(account), account };
}

function stored(account: number, recorded = account): StoredKeyRef {
  return {
    name: `Key ${account}`,
    accountPublicKey: keysAt(account).accountPublicKey,
    account: recorded,
  };
}

const indices = (rows: readonly PhraseAccountRow[]) =>
  rows.map((r) => r.account);
const range = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => from + i);

describe('listPhraseAccounts', () => {
  it('refuses a phrase that does not give the source key at its index (account key differs)', async () => {
    await expect(
      listPhraseAccounts({
        derive: fakeDerive(),
        source: { ...source(0), accountPublicKey: hex('b', 0) },
        storedKeys: [],
      }),
    ).rejects.toBeInstanceOf(PhraseMismatchError);
  });

  it('refuses a phrase that does not give the source key at its index (encryption key differs)', async () => {
    await expect(
      listPhraseAccounts({
        derive: fakeDerive(),
        source: { ...source(0), encryptionPublicKey: hex('f', 0) },
        storedKeys: [],
      }),
    ).rejects.toBeInstanceOf(PhraseMismatchError);
  });

  it('refuses a key whose recorded index is not the one the phrase gives it', async () => {
    // Keys of account 3 recorded as account 4: the phrase gives other keys at 4.
    await expect(
      listPhraseAccounts({
        derive: fakeDerive(),
        source: { ...keysAt(3), account: 4 },
        storedKeys: [stored(3, 4)],
      }),
    ).rejects.toBeInstanceOf(PhraseMismatchError);
  });

  it('passes the derive error on (an invalid phrase)', async () => {
    const error = Object.assign(new Error('bad words'), {
      name: 'DartWasmError',
      code: 'InvalidInput',
    });
    await expect(
      listPhraseAccounts({
        derive: () => Promise.reject(error),
        source: source(0),
        storedKeys: [],
      }),
    ).rejects.toBe(error);
  });

  it('lists accounts 0 to 19 for a phrase with one stored account, next is 1', async () => {
    const derive = fakeDerive();
    const result = await listPhraseAccounts({
      derive,
      source: source(0),
      storedKeys: [stored(0)],
    });
    expect(indices(result.rows)).toEqual(range(0, ACCOUNT_GAP));
    expect(result.next).toBe(1);
    expect(result.more).toBe(false);
    expect(result.rows[0]).toMatchObject({
      account: 0,
      path: "m/44'/595'/0'/0/0",
      storedAs: 'Key 0',
      publicKeys: keysAt(0),
    });
    expect(result.rows[0].storedIndexDiffers).toBeUndefined();
    expect(result.rows[1].storedAs).toBeUndefined();
    // No row was asked about on chain.
    expect(result.rows.every((r) => r.registeredDid === undefined)).toBe(true);
    // No call derives more than the worker takes.
    for (const [accounts] of derive.mock.calls) {
      expect(accounts.length).toBeLessThanOrEqual(64);
    }
  });

  it('next is the lowest index not stored', async () => {
    const result = await listPhraseAccounts({
      derive: fakeDerive(),
      source: source(2),
      storedKeys: [stored(0), stored(2)],
    });
    expect(result.next).toBe(1);
    expect(indices(result.rows)).toEqual(range(0, 2 + ACCOUNT_GAP));
  });

  it('a registered account that is not stored is not offered as next', async () => {
    const result = await listPhraseAccounts({
      derive: fakeDerive(),
      source: source(0),
      storedKeys: [stored(0)],
      knownRegistrations: new Map([
        [keysAt(1).accountPublicKey, '0x' + '42'.repeat(32)],
        [keysAt(2).accountPublicKey, null],
      ]),
    });
    expect(result.rows[1].registeredDid).toBe('0x' + '42'.repeat(32));
    expect(result.rows[2].registeredDid).toBeNull();
    expect(result.next).toBe(2);
  });

  it('keeps looking while an account in the last 20 is in use', async () => {
    // 10 is in use, so 20 to 29 are looked at; 25 is in use there, so the list runs to 44.
    const result = await listPhraseAccounts({
      derive: fakeDerive(),
      source: source(10),
      storedKeys: [stored(10), stored(25)],
    });
    expect(indices(result.rows)).toEqual(range(0, 25 + ACCOUNT_GAP));
    expect(result.next).toBe(0);
    expect(result.more).toBe(false);
  });

  it('stops at 200 with `more`', async () => {
    const storedKeys = range(0, 195).map((a) => stored(a));
    const result = await listPhraseAccounts({
      derive: fakeDerive(),
      source: source(0),
      storedKeys,
    });
    expect(indices(result.rows)).toEqual(range(0, MAX_ACCOUNTS_LISTED));
    expect(result.more).toBe(true);
    expect(result.next).toBe(195);
    const more = await listPhraseAccounts({
      derive: fakeDerive(),
      source: source(0),
      storedKeys,
      maxListed: 2 * MAX_ACCOUNTS_LISTED,
    });
    expect(indices(more.rows)).toEqual(range(0, 194 + ACCOUNT_GAP));
    expect(more.more).toBe(false);
  });

  it('a source account far from 0 is listed with its own window', async () => {
    const result = await listPhraseAccounts({
      derive: fakeDerive(),
      source: source(1000),
      storedKeys: [stored(0), stored(1000)],
    });
    expect(indices(result.rows)).toEqual([
      ...range(0, ACCOUNT_GAP),
      ...range(1000, 1000 + ACCOUNT_GAP),
    ]);
    expect(result.next).toBe(1);
  });

  it('the window of a source at the last index stops at 2^31 - 1', async () => {
    const last = 0x7fffffff;
    const result = await listPhraseAccounts({
      derive: fakeDerive(),
      source: source(last),
      storedKeys: [stored(last)],
    });
    expect(result.rows.at(-1)?.account).toBe(last);
    expect(result.next).toBe(0);
  });

  it('matches stored keys by public key, not by their recorded index', async () => {
    // Account 3's keys stored with a file that claims account 7.
    const result = await listPhraseAccounts({
      derive: fakeDerive(),
      source: source(0),
      storedKeys: [stored(0), stored(3, 7), stored(5, null as never)],
    });
    expect(result.rows[3]).toMatchObject({
      storedAs: 'Key 3',
      storedIndexDiffers: true,
    });
    expect(result.rows[5]).toMatchObject({
      storedAs: 'Key 5',
      storedIndexDiffers: true,
    });
    expect(result.rows[7].storedAs).toBeUndefined();
  });

  it('keys differing only in case or `0x` are the same key', async () => {
    const upper = (k: string) => k.slice(2).toUpperCase();
    const result = await listPhraseAccounts({
      derive: fakeDerive(),
      source: {
        accountPublicKey: upper(keysAt(0).accountPublicKey),
        encryptionPublicKey: '0X' + upper(keysAt(0).encryptionPublicKey),
        account: 0,
      },
      storedKeys: [
        { ...stored(1), accountPublicKey: upper(keysAt(1).accountPublicKey) },
      ],
      knownRegistrations: new Map([
        ['0X' + upper(keysAt(2).accountPublicKey), '0x' + '42'.repeat(32)],
      ]),
    });
    expect(result.rows[1].storedAs).toBe('Key 1');
    expect(result.rows[2].registeredDid).toBe('0x' + '42'.repeat(32));
    expect(result.next).toBe(0);
  });
});

describe('nextAccount', () => {
  it('is the index after the last row when every row is in use', () => {
    const rows = [0, 1].map((account) => ({
      account,
      path: '',
      publicKeys: keysAt(account),
      storedAs: 'x',
    }));
    expect(nextAccount(rows)).toBe(2);
    expect(nextAccount([])).toBe(0);
  });
});

function chainWith(answers: Record<string, string | null> | Error) {
  const multi = vi.fn(async (keys: string[]) => {
    if (answers instanceof Error) throw answers;
    return keys.map((k) => {
      const did = answers[k] ?? null;
      return did === null
        ? { isNone: true, isEmpty: true }
        : {
            isNone: false,
            isEmpty: false,
            unwrap: () => ({ toString: () => did }),
          };
    });
  });
  const at = vi.fn(async () => ({
    query: { confidentialAssets: { accountDid: { multi } } },
  }));
  const api = {
    rpc: { chain: { getFinalizedHead: async () => '0xhead' } },
    at,
  } as unknown as ApiPromise;
  return { api, multi, at };
}

describe('findRegisteredAccounts', () => {
  const DID = '0x' + '42'.repeat(32);

  it('asks only about rows not stored here, at the finalized head', async () => {
    const { rows } = await listPhraseAccounts({
      derive: fakeDerive(),
      source: source(0),
      storedKeys: [stored(0)],
    });
    const { api, multi, at } = chainWith({
      [keysAt(1).accountPublicKey]: DID,
    });
    const found = await findRegisteredAccounts({ rows, polkadotApi: api });
    expect(at).toHaveBeenCalledWith('0xhead');
    expect(multi).toHaveBeenCalledTimes(1);
    expect(multi.mock.calls[0][0]).toEqual(
      range(1, ACCOUNT_GAP).map((a) => keysAt(a).accountPublicKey),
    );
    expect(found[0].registeredDid).toBeUndefined();
    expect(found[1].registeredDid).toBe(DID);
    expect(found[2].registeredDid).toBeNull();
    expect(nextAccount(found)).toBe(2);
    // Asked rows are not asked again.
    multi.mockClear();
    const again = await findRegisteredAccounts({
      rows: found,
      polkadotApi: api,
    });
    expect(multi).not.toHaveBeenCalled();
    expect(again).toEqual(found);
  });

  it('a failed read throws (never an empty result)', async () => {
    const { rows } = await listPhraseAccounts({
      derive: fakeDerive(),
      source: source(0),
      storedKeys: [stored(0)],
    });
    const { api } = chainWith(new Error('disconnected'));
    await expect(
      findRegisteredAccounts({ rows, polkadotApi: api }),
    ).rejects.toThrow('disconnected');
  });
});
