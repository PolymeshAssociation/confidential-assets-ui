import { TransactionError } from '@/services/transaction/outcome';
import { extrinsicFailed } from '@/test/fakeEvents';
import type { ApiPromise } from '@polkadot/api';
import { describe, expect, it, vi } from 'vitest';
import { AssetAdminRefusedError } from '../assetAdminErrors';
import {
  queryAssetFreeze,
  setConfidentialAssetFrozen,
} from '../setAssetFrozen';
import {
  BLOCK,
  LEAF,
  adminApi,
  frozenEvent,
  included,
  leafEvent,
  registry,
  unfrozenEvent,
} from './fixtures/assetAdmin';

describe('setConfidentialAssetFrozen', () => {
  it('returns changed, origin Issuer and the leaf from AssetFrozen and AssetStateLeafUpdated', async () => {
    const { api, setAssetFrozen } = adminApi();
    const submitTransaction = vi.fn(async () =>
      included([leafEvent(7, LEAF), frozenEvent(7, 'Issuer')]),
    );
    const result = await setConfidentialAssetFrozen({
      assetId: '7',
      frozen: true,
      polkadotApi: api,
      submitTransaction,
    });
    expect(setAssetFrozen).toHaveBeenCalledWith('7', true);
    expect(submitTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ tag: 'confidentialAssets.setAssetFrozen' }),
    );
    expect(result).toMatchObject({
      changed: true,
      origin: 'Issuer',
      assetLeaf: LEAF,
      blockNumber: 9,
    });
  });

  it('returns the unfreeze origin from AssetUnfrozen', async () => {
    const { api } = adminApi();
    const result = await setConfidentialAssetFrozen({
      assetId: '7',
      frozen: false,
      polkadotApi: api,
      submitTransaction: async () =>
        included([unfrozenEvent(7, 'Root'), leafEvent(7, LEAF)]),
    });
    expect(result).toMatchObject({
      changed: true,
      origin: 'Root',
      assetLeaf: LEAF,
    });
  });

  it('changed is false when the block has no freeze event for the asset', async () => {
    const { api } = adminApi();
    const result = await setConfidentialAssetFrozen({
      assetId: '7',
      frozen: true,
      polkadotApi: api,
      submitTransaction: async () => included([]),
    });
    expect(result.changed).toBe(false);
    expect(result.origin).toBeUndefined();
    expect(result.assetLeaf).toBeUndefined();
  });

  it('ignores a freeze event of another asset in the same block', async () => {
    const { api } = adminApi();
    const result = await setConfidentialAssetFrozen({
      assetId: '7',
      frozen: true,
      polkadotApi: api,
      submitTransaction: async () =>
        included([frozenEvent(8, 'Issuer'), leafEvent(8, LEAF)]),
    });
    expect(result.changed).toBe(false);
  });

  it('wraps a confidentialAssets module error as AssetAdminRefusedError with its name', async () => {
    for (const name of ['AssetFrozenByRoot', 'NotAssetOwner']) {
      const { api } = adminApi();
      const refusal = new TransactionError({
        stage: 'included',
        events: [extrinsicFailed(name)],
        error: name,
      });
      const err = await setConfidentialAssetFrozen({
        assetId: '7',
        frozen: true,
        polkadotApi: api,
        submitTransaction: async () => {
          throw refusal;
        },
      }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AssetAdminRefusedError);
      expect((err as AssetAdminRefusedError).dispatchError).toBe(name);
      expect((err as AssetAdminRefusedError).cause).toBe(refusal);
    }
  });

  it('rethrows a transaction that was never sent, or was lost, unchanged', async () => {
    for (const submission of [
      { stage: 'notSent' as const, error: 'Cancelled' },
      { stage: 'lost' as const, error: 'disconnected' },
    ]) {
      const { api } = adminApi();
      const error = new TransactionError(submission);
      await expect(
        setConfidentialAssetFrozen({
          assetId: '7',
          frozen: false,
          polkadotApi: api,
          submitTransaction: async () => {
            throw error;
          },
        }),
      ).rejects.toBe(error);
    }
  });

  it('refuses a malformed asset ID before submitting', async () => {
    const { api } = adminApi();
    const submitTransaction = vi.fn();
    await expect(
      setConfidentialAssetFrozen({
        assetId: '7x',
        frozen: true,
        polkadotApi: api,
        submitTransaction,
      }),
    ).rejects.toThrow('not an asset ID');
    expect(submitTransaction).not.toHaveBeenCalled();
  });
});

describe('queryAssetFreeze', () => {
  const readApi = (frozen: 'Issuer' | 'Root' | null, fail?: Error) =>
    ({
      rpc: {
        chain: {
          getHeader: async () => ({
            hash: registry.createType('Hash', BLOCK),
          }),
        },
      },
      at: async () => ({
        query: {
          confidentialAssets: {
            assetFrozen: async () => {
              if (fail) throw fail;
              return registry.createType(
                'Option<PalletConfidentialAssetsFreezeOrigin>',
                frozen,
              );
            },
            assetLeaves: async () =>
              registry.createType(
                'Option<PolymeshDartCurveTreeCommonCompressedLeafValue>',
                { point: LEAF },
              ),
          },
        },
      }),
    }) as unknown as ApiPromise;

  it('Issuer, Root and null from the Option; rethrows a chain error', async () => {
    for (const frozenBy of ['Issuer', 'Root', null] as const) {
      expect(await queryAssetFreeze(readApi(frozenBy), '7')).toEqual({
        assetId: '7',
        blockHash: BLOCK,
        frozenBy,
        assetLeaf: LEAF,
      });
    }
    const boom = new Error('connection lost');
    await expect(queryAssetFreeze(readApi(null, boom), '7')).rejects.toBe(boom);
  });
});
