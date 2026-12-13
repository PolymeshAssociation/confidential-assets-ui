import type { ApiPromise } from '@polkadot/api';
import { describe, expect, it, vi } from 'vitest';
import {
  FALLBACK_DECRYPT_MAX_AMOUNT,
  keyHolderAssetIds,
  keyHolderRoles,
  largestSupply,
  queryKeyHolderAssets,
  queryKeyHolderMaxAmount,
  queryMaxAssetId,
  querySupplyBound,
} from '../keyHolderAssets';

const ME = '0x' + 'aa'.repeat(32);
const MY_ENC = '0x' + 'bb'.repeat(32);
const OTHER = '0x' + 'cc'.repeat(32);
const OTHER_ENC = '0x' + 'dd'.repeat(32);

const hex = (h: string) => ({ toHex: () => h });

/** A fake api over `assets` (keys) and `supplies` (details), by asset ID. */
function fakeApi(
  assets: { assetId: number; mediators: string[]; encKeys: string[] }[],
  supplies: Record<number, bigint>,
  nextAssetId = 10,
) {
  const detail = (id: number) =>
    id in supplies
      ? {
          isSome: true,
          unwrap: () => ({ totalSupply: { toBigInt: () => supplies[id] } }),
        }
      : { isSome: false };
  const query = {
    confidentialAssets: {
      keys: {
        entries: vi.fn(async () =>
          assets.map((a) => [
            { args: [{ toNumber: () => a.assetId }] },
            {
              isNone: false,
              unwrap: () => ({
                mediators: a.mediators.map(hex),
                encKeys: a.encKeys.map(hex),
              }),
            },
          ]),
        ),
      },
      details: {
        multi: vi.fn(async (ids: number[]) => ids.map(detail)),
        entries: vi.fn(async () =>
          Object.keys(supplies).map((id) => [
            { args: [{ toNumber: () => Number(id) }] },
            detail(Number(id)),
          ]),
        ),
      },
      nextAssetId: vi.fn(async () => ({ toNumber: () => nextAssetId })),
    },
  };
  const api = { query, at: vi.fn(async () => ({ query })) };
  return api as unknown as ApiPromise & { at: ReturnType<typeof vi.fn> };
}

describe('keyHolderAssets', () => {
  it('largestSupply picks the largest, skipping missing values', () => {
    expect(largestSupply([])).toBeNull();
    expect(largestSupply([null, undefined])).toBeNull();
    expect(largestSupply(['5', 7n, null, '18446744073709551615'])).toBe(
      2n ** 64n - 1n,
    );
    expect(largestSupply(['0'])).toBe(0n);
  });

  it('keyHolderAssetIds matches mediators by account key and auditors by encryption key', () => {
    const assets = [
      {
        assetId: 1,
        mediators: [ME.toUpperCase().replace('0X', '0x')],
        encKeys: [],
      },
      { assetId: 2, mediators: [OTHER], encKeys: [MY_ENC] },
      { assetId: 3, mediators: [OTHER], encKeys: [OTHER_ENC] },
    ];
    expect(keyHolderAssetIds(assets, ME, MY_ENC)).toEqual([1, 2]);
    expect(keyHolderAssetIds(assets, OTHER_ENC, OTHER_ENC)).toEqual([3]);
  });

  it('falls back to unbounded', () => {
    expect(FALLBACK_DECRYPT_MAX_AMOUNT).toBeNull();
  });

  it('a key in encKeys only is an auditor; one in mediators is a mediator', () => {
    const assets = [
      { assetId: 1, mediators: [], encKeys: [MY_ENC] },
      // A mediator's encryption key is in encKeys too: still a mediator.
      { assetId: 2, mediators: [ME], encKeys: [MY_ENC] },
      { assetId: 3, mediators: [OTHER], encKeys: [OTHER_ENC] },
    ];
    expect(keyHolderRoles(assets, ME, MY_ENC)).toEqual([
      { assetId: 1, role: 'auditor' },
      { assetId: 2, role: 'mediator' },
    ]);
  });

  it("reads the key's assets with their roles and supplies", async () => {
    const api = fakeApi(
      [
        { assetId: 4, mediators: [], encKeys: [MY_ENC] },
        { assetId: 2, mediators: [ME], encKeys: [MY_ENC] },
        { assetId: 3, mediators: [], encKeys: [OTHER_ENC] },
      ],
      { 2: 50n, 3: 900n, 4: 70n },
    );
    expect(
      await queryKeyHolderAssets(api, {
        accountPublicKey: ME,
        encryptionPublicKey: MY_ENC,
      }),
    ).toEqual([
      { assetId: 2, role: 'mediator', totalSupply: 50n },
      { assetId: 4, role: 'auditor', totalSupply: 70n },
    ]);
  });

  it("the supply bound is the largest of the key's assets; with none, the largest of all", async () => {
    const api = fakeApi(
      [
        { assetId: 1, mediators: [], encKeys: [MY_ENC] },
        { assetId: 2, mediators: [ME], encKeys: [MY_ENC] },
        { assetId: 3, mediators: [], encKeys: [OTHER_ENC] },
      ],
      { 1: 10n, 2: 20n, 3: 900n },
    );
    expect(
      await querySupplyBound(api, {
        accountPublicKey: ME,
        encryptionPublicKey: MY_ENC,
      }),
    ).toBe(20n);
    const stranger = '0x' + 'ee'.repeat(32);
    expect(
      await querySupplyBound(api, {
        accountPublicKey: stranger,
        encryptionPublicKey: stranger,
      }),
    ).toBe(900n);
    // Today's provider bound stays unbounded for a key no asset names.
    expect(await queryKeyHolderMaxAmount(api, stranger, stranger)).toBeNull();
    expect(await queryKeyHolderMaxAmount(api, ME, MY_ENC)).toBe(20n);
  });

  it('reads nextAssetId at a given block', async () => {
    const api = fakeApi([], {}, 14);
    expect(await queryMaxAssetId(api)).toBe(13);
    expect(api.at).not.toHaveBeenCalled();
    expect(await queryMaxAssetId(api, '0x01')).toBe(13);
    expect(api.at).toHaveBeenCalledWith('0x01');
    expect(await queryMaxAssetId(fakeApi([], {}, 0))).toBeNull();
  });
});
