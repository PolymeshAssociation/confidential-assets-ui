import { queryKeyHolderBounds } from '@/services/confidential/keyHolderAssets';
import type { ApiPromise } from '@polkadot/api';
import { describe, expect, it, vi } from 'vitest';
import {
  resolveKeyHolderBounds,
  resolveMaxAmount,
} from '../useKeyHolderBounds';

const ME = '0x' + 'aa'.repeat(32);
const MY_ENC = '0x' + 'bb'.repeat(32);
const OTHER_ENC = '0x' + 'dd'.repeat(32);

/** Assets 1 (audited by MY_ENC, supply 70) and 2 (someone else's, supply 900). */
function fakeApi() {
  const supplies: Record<number, bigint> = { 1: 70n, 2: 900n };
  const detail = (id: number) => ({
    isSome: true,
    unwrap: () => ({ totalSupply: { toBigInt: () => supplies[id] } }),
  });
  const query = {
    confidentialAssets: {
      keys: {
        entries: async () =>
          [
            [1, [MY_ENC]],
            [2, [OTHER_ENC]],
          ].map(([id, enc]) => [
            { args: [{ toNumber: () => id }] },
            {
              isNone: false,
              unwrap: () => ({
                mediators: [],
                encKeys: (enc as string[]).map((h) => ({ toHex: () => h })),
              }),
            },
          ]),
      },
      details: {
        multi: async (ids: number[]) => ids.map(detail),
        entries: async () =>
          [1, 2].map((id) => [{ args: [{ toNumber: () => id }] }, detail(id)]),
      },
      nextAssetId: async () => ({ toNumber: () => 3 }),
    },
  };
  return { query, at: async () => ({ query }) } as unknown as ApiPromise;
}

describe('useKeyHolderBounds', () => {
  it("without a stored setting, equals today's bounds for a key an asset names", async () => {
    const api = fakeApi();
    const keys = { accountPublicKey: ME, encryptionPublicKey: MY_ENC };
    const ours = await resolveKeyHolderBounds(api, keys, { mode: 'supply' });
    expect(ours).toEqual(await queryKeyHolderBounds(api, ME, MY_ENC));
    expect(ours).toEqual({ maxAmount: 70n, maxAssetId: 2 });
  });

  it('a key no asset names gets the largest supply on chain, not unbounded', async () => {
    const api = fakeApi();
    const stranger = '0x' + 'ee'.repeat(32);
    const keys = { accountPublicKey: stranger, encryptionPublicKey: stranger };
    expect(
      (await resolveKeyHolderBounds(api, keys, { mode: 'supply' })).maxAmount,
    ).toBe(900n);
    expect(
      (await queryKeyHolderBounds(api, stranger, stranger)).maxAmount,
    ).toBeNull();
  });

  it('custom and none read no supply', async () => {
    const supply = vi.fn(async () => 1n);
    expect(
      await resolveMaxAmount({ mode: 'custom', custom: '500' }, supply),
    ).toBe(500n);
    expect(await resolveMaxAmount({ mode: 'none' }, supply)).toBeNull();
    expect(supply).not.toHaveBeenCalled();
    expect(await resolveMaxAmount({ mode: 'supply' }, supply)).toBe(1n);
  });
});
