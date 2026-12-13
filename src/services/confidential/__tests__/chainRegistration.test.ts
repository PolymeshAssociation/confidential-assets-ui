import type { ApiPromise } from '@polkadot/api';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findAccountLeaves } from '../accountLeafLookup';
import { findChainRegistration } from '../chainRegistration';

vi.mock('../finalizedBlock', () => ({
  readFinalizedBlock: async () => ({ number: 100, hash: '0xfinal' }),
}));
vi.mock('../accountLeafLookup', () => ({ findAccountLeaves: vi.fn() }));

const COMMITMENT = `0x${'c1'.repeat(32)}`;
const DID = `0x${'d1'.repeat(32)}`;

const option = (hex: string | null) => ({
  isSome: hex !== null,
  isNone: hex === null,
  unwrap: () => ({ toHex: () => hex! }),
});

/** A node whose leaf 5 is this registration's commitment. */
function fakeApi() {
  const accountLeaves = vi.fn(async (index: bigint) =>
    option(index === 5n ? COMMITMENT : `0x${'ee'.repeat(32)}`),
  );
  const at = {
    query: {
      confidentialAssets: {
        accountAssetRegistrations: async () => ({ isTrue: true }),
        accountDid: async () => option(DID),
        accountLeaves,
      },
    },
  };
  return {
    api: { at: async () => at } as unknown as ApiPromise,
    accountLeaves,
  };
}

const dart = {
  historyStart: async () => ({ commitment: COMMITMENT.toUpperCase() }),
} as unknown as Parameters<typeof findChainRegistration>[0]['dart'];

describe('findChainRegistration with a saved leaf index', () => {
  beforeEach(() => {
    vi.mocked(findAccountLeaves).mockReset();
    vi.mocked(findAccountLeaves).mockResolvedValue({
      found: new Map([[COMMITMENT, 5n]]),
      complete: true,
    } as Awaited<ReturnType<typeof findAccountLeaves>>);
  });

  it('uses a saved index the chain confirms, without searching', async () => {
    const { api, accountLeaves } = fakeApi();
    const found = await findChainRegistration({
      polkadotApi: api,
      dart,
      assetId: 7,
      accountPublicKey: '0xacc',
      knownLeafIndex: 5n,
    });
    expect(found).toMatchObject({
      kind: 'found',
      registration: { leafIndex: '5', commitment: COMMITMENT, did: DID },
    });
    expect(accountLeaves).toHaveBeenCalledWith(5n);
    expect(findAccountLeaves).not.toHaveBeenCalled();
  });

  it('searches when the saved index holds another commitment', async () => {
    const { api } = fakeApi();
    const found = await findChainRegistration({
      polkadotApi: api,
      dart,
      assetId: 7,
      accountPublicKey: '0xacc',
      knownLeafIndex: 9n,
    });
    expect(found).toMatchObject({
      kind: 'found',
      registration: { leafIndex: '5' },
    });
    expect(findAccountLeaves).toHaveBeenCalledOnce();
  });

  it('searches when nothing is saved', async () => {
    const { api, accountLeaves } = fakeApi();
    await findChainRegistration({
      polkadotApi: api,
      dart,
      assetId: 7,
      accountPublicKey: '0xacc',
      knownLeafIndex: null,
    });
    expect(accountLeaves).not.toHaveBeenCalled();
    expect(findAccountLeaves).toHaveBeenCalledOnce();
  });
});
