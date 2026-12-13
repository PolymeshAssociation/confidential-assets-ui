import type { ApiPromise } from '@polkadot/api';
import { describe, expect, it, vi } from 'vitest';
import { queryPartyAccount } from '../queryPartyAccount';

const ENC = '0x' + '11'.repeat(32);
const ACCOUNT = '0x' + '22'.repeat(32);
const DID = '0x' + '33'.repeat(32);

const some = (hex: string) => ({
  isNone: false,
  isSome: true,
  unwrap: () => ({ toHex: () => hex }),
});
const none = { isNone: true, isSome: false, unwrap: () => undefined };

function fakeApi(chain: { account?: string; did?: string; error?: Error }) {
  const accountDid = vi.fn(async () => (chain.did ? some(chain.did) : none));
  const api = {
    rpc: { chain: { getHeader: async () => ({ hash: '0xbest' }) } },
    at: async () => ({
      query: {
        confidentialAssets: {
          encryptionKeyAccount: async () => {
            if (chain.error) throw chain.error;
            return chain.account ? some(chain.account) : none;
          },
          accountDid,
        },
      },
    }),
  } as unknown as ApiPromise;
  return { api, accountDid };
}

describe('queryPartyAccount', () => {
  it('returns the account key and the DID', async () => {
    const { api } = fakeApi({ account: ACCOUNT, did: DID });
    await expect(queryPartyAccount(api, ENC)).resolves.toEqual({
      encryptionKey: ENC,
      accountPublicKey: ACCOUNT,
      did: DID,
    });
  });

  it('returns nulls when no account registered the key, without reading accountDid', async () => {
    const { api, accountDid } = fakeApi({});
    await expect(queryPartyAccount(api, ENC)).resolves.toEqual({
      encryptionKey: ENC,
      accountPublicKey: null,
      did: null,
    });
    expect(accountDid).not.toHaveBeenCalled();
  });

  it('returns a null DID when the account has none', async () => {
    const { api } = fakeApi({ account: ACCOUNT });
    await expect(queryPartyAccount(api, ENC)).resolves.toEqual({
      encryptionKey: ENC,
      accountPublicKey: ACCOUNT,
      did: null,
    });
  });

  it('rethrows a chain error', async () => {
    const error = new Error('connection lost');
    const { api } = fakeApi({ error });
    await expect(queryPartyAccount(api, ENC)).rejects.toBe(error);
  });
});
