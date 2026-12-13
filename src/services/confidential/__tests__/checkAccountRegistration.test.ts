import type { ApiPromise } from '@polkadot/api';
import { describe, expect, it } from 'vitest';
import { checkAccountRegistration } from '../checkAccountRegistration';

const KEY = '0x' + '11'.repeat(32);
const DID = '0x' + '42'.repeat(32);

function apiWith(accountDid: (key: string) => Promise<unknown>): ApiPromise {
  return {
    query: { confidentialAssets: { accountDid } },
  } as unknown as ApiPromise;
}

describe('checkAccountRegistration', () => {
  it('a read error is thrown', async () => {
    const api = apiWith(() => Promise.reject(new Error('disconnected')));
    await expect(
      checkAccountRegistration({ accountPublicKey: KEY, polkadotApi: api }),
    ).rejects.toThrow('disconnected');
  });

  it('None is null', async () => {
    const api = apiWith(() =>
      Promise.resolve({ isNone: true, isEmpty: true, toString: () => '' }),
    );
    await expect(
      checkAccountRegistration({ accountPublicKey: KEY, polkadotApi: api }),
    ).resolves.toBeNull();
  });

  it('a value is its DID', async () => {
    const api = apiWith(() =>
      Promise.resolve({ isNone: false, isEmpty: false, toString: () => DID }),
    );
    await expect(
      checkAccountRegistration({ accountPublicKey: KEY, polkadotApi: api }),
    ).resolves.toBe(DID);
  });
});
