import { createLatestRequest } from '@/utils/latestRequest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AccountKeyState,
  AssetRegistrationStatus,
} from '../accountKeyCheck';
import { checkAccountKey, checkAssetRegistration } from '../accountKeyCheck';
import type { ChainQuery } from '../chainBlock';
import {
  readAccountEncryptionKey,
  readIsRegisteredForAsset,
} from '../chainReads';

vi.mock('../chainReads', () => ({
  readAccountEncryptionKey: vi.fn(),
  readIsRegisteredForAsset: vi.fn(),
}));

const api = {} as ChainQuery;
const KEY_A = 'aa'.repeat(32);
const KEY_B = '0x' + 'BB'.repeat(32);
const ENC_A = '0x' + '0a'.repeat(32);
const ENC_B = '0x' + '0b'.repeat(32);
const messages = {
  notRegistered: 'Receiver account is not registered on-chain',
  failed: 'Failed to validate receiver account',
};

/** A promise settled from the test. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.mocked(readAccountEncryptionKey).mockReset();
  vi.mocked(readIsRegisteredForAsset).mockReset();
});

describe('checkAccountKey', () => {
  /** Runs a check as the hook does: a token per key from one tracker; the states in order. */
  function checker() {
    const latest = createLatestRequest();
    const states: AccountKeyState[] = [];
    const run = (accountKey: string, withApi: ChainQuery | null = api) => {
      const token = latest.begin();
      return checkAccountKey({
        api: withApi,
        accountKey,
        messages,
        isCurrent: () => latest.isCurrent(token),
        set: (s) => states.push(s),
      });
    };
    return { run, states, last: () => states[states.length - 1] };
  }

  it('drops a late answer for an earlier key (item 14)', async () => {
    const first = deferred<string | null>();
    const second = deferred<string | null>();
    vi.mocked(readAccountEncryptionKey)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const c = checker();
    const a = c.run(KEY_A);
    const b = c.run(KEY_B);
    second.resolve(ENC_B);
    await b;
    expect(c.last()).toEqual({
      encryptionKey: ENC_B,
      isValidating: false,
      error: '',
    });
    // The earlier key answers last: nothing changes.
    first.resolve(ENC_A);
    await a;
    expect(c.last().encryptionKey).toBe(ENC_B);
    expect(c.states.some((s) => s.encryptionKey === ENC_A)).toBe(false);
  });

  it('drops a late failure for an earlier key too', async () => {
    const first = deferred<string | null>();
    vi.mocked(readAccountEncryptionKey)
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(ENC_B);
    const c = checker();
    const a = c.run(KEY_A);
    await c.run(KEY_B);
    first.reject(new Error('gone'));
    await a;
    expect(c.last()).toEqual({
      encryptionKey: ENC_B,
      isValidating: false,
      error: '',
    });
  });

  it('reads the trimmed key with 0x, its case kept, and shows the encryption key', async () => {
    vi.mocked(readAccountEncryptionKey).mockResolvedValueOnce(ENC_B);
    const c = checker();
    await c.run(`  ${KEY_B}  `);
    expect(readAccountEncryptionKey).toHaveBeenCalledWith(api, KEY_B);
    expect(c.states.map((s) => s.isValidating)).toEqual([true, false]);
    expect(c.last().encryptionKey).toBe(ENC_B);
  });

  it("uses the dialog's lines for an unregistered account and a failed read", async () => {
    vi.mocked(readAccountEncryptionKey)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('rpc'));
    const c = checker();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await c.run(KEY_A);
    expect(c.last().error).toBe(messages.notRegistered);
    await c.run(KEY_A);
    expect(c.last().error).toBe(messages.failed);
  });

  it('checks the form first and reads nothing for a bad key', async () => {
    const c = checker();
    await c.run('');
    expect(c.last()).toEqual({
      encryptionKey: '',
      isValidating: false,
      error: '',
    });
    await c.run('0x1234');
    expect(c.last().error).toBe(
      'Account key must be exactly 64 hex characters',
    );
    await c.run('zz'.repeat(32));
    expect(c.last().error).toBe('Invalid hex format');
    await c.run(KEY_A, null);
    expect(c.last().error).toBe('API not connected');
    expect(readAccountEncryptionKey).not.toHaveBeenCalled();
  });
});

describe('checkAssetRegistration', () => {
  function checker() {
    const latest = createLatestRequest();
    const states: AssetRegistrationStatus[] = [];
    const run = (accountKey: string, assetId: string) => {
      const token = latest.begin();
      return checkAssetRegistration({
        api,
        accountKey,
        assetId,
        isCurrent: () => latest.isCurrent(token),
        set: (s) => states.push(s),
      });
    };
    return { run, states, last: () => states[states.length - 1] };
  }

  it('drops a late answer for an earlier asset (item 14)', async () => {
    const first = deferred<boolean>();
    vi.mocked(readIsRegisteredForAsset)
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(false);
    const c = checker();
    const a = c.run(KEY_A, '1');
    await c.run(KEY_A, '2');
    expect(c.last()).toBe('not-registered');
    first.resolve(true);
    await a;
    expect(c.last()).toBe('not-registered');
    expect(c.states).not.toContain('registered');
  });

  it('reads the key with 0x and the asset as a number', async () => {
    vi.mocked(readIsRegisteredForAsset).mockResolvedValueOnce(true);
    const c = checker();
    await c.run(KEY_A, '12');
    expect(readIsRegisteredForAsset).toHaveBeenCalledWith(
      api,
      `0x${KEY_A}`,
      12,
    );
    expect(c.states).toEqual(['checking', 'registered']);
  });

  it('is idle with nothing to check, and failed when the read throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(readIsRegisteredForAsset).mockRejectedValueOnce(new Error('rpc'));
    const c = checker();
    await c.run('', '1');
    await c.run(KEY_A, '');
    await c.run(KEY_A, 'x1');
    expect(c.states).toEqual(['idle', 'idle', 'idle']);
    await c.run(KEY_A, '1');
    expect(c.last()).toBe('failed');
  });
});
