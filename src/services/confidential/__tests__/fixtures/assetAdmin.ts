/**
 * Fake API and events for the asset administration services' unit tests: the events carry
 * real codecs (polymesh-types' registry).
 */

import type { FakeEvent } from '@/test/fakeEvents';
import { fakeApi, fakeRecord } from '@/test/fakeEvents';
import { hex32 } from '@/test/hex';
import { polymeshRegistry } from '@/test/polymeshRegistry';
import type { ApiPromise } from '@polkadot/api';
import { vi } from 'vitest';

export const registry = polymeshRegistry();
export const LEAF = hex32('1e');
export const BLOCK = hex32('0f');

const matcher = (method: string) => ({
  is: (e: FakeEvent) =>
    e.section === 'confidentialAssets' && e.method === method,
});

/** A fake API with the freeze events, the extrinsic and a real registry for the event data. */
export function adminApi() {
  const api = fakeApi() as unknown as {
    events: { confidentialAssets: Record<string, unknown> };
    tx?: unknown;
  };
  Object.assign(api.events.confidentialAssets, {
    AssetFrozen: matcher('AssetFrozen'),
    AssetUnfrozen: matcher('AssetUnfrozen'),
    AssetStateLeafUpdated: matcher('AssetStateLeafUpdated'),
    AssetUpdated: matcher('AssetUpdated'),
  });
  const setAssetFrozen = vi.fn((...args: unknown[]) => ({ args }));
  const updateAssetKeys = vi.fn((...args: unknown[]) => ({ args }));
  api.tx = { confidentialAssets: { setAssetFrozen, updateAssetKeys } };
  return {
    api: api as unknown as ApiPromise,
    setAssetFrozen,
    updateAssetKeys,
  };
}

const origin = (o: 'Issuer' | 'Root') =>
  registry.createType('PalletConfidentialAssetsFreezeOrigin', o);
export const frozenEvent = (assetId: number, o: 'Issuer' | 'Root') =>
  fakeRecord({
    section: 'confidentialAssets',
    method: 'AssetFrozen',
    data: {
      assetId: registry.createType('u32', assetId),
      freezeOrigin: origin(o),
    },
  });
export const unfrozenEvent = (assetId: number, o: 'Issuer' | 'Root') =>
  fakeRecord({
    section: 'confidentialAssets',
    method: 'AssetUnfrozen',
    data: {
      assetId: registry.createType('u32', assetId),
      unfreezeOrigin: origin(o),
    },
  });
export const leafEvent = (leafIndex: number, leaf: string) =>
  fakeRecord({
    section: 'confidentialAssets',
    method: 'AssetStateLeafUpdated',
    data: {
      leafIndex: registry.createType('u64', leafIndex),
      assetLeaf: registry.createType(
        'PolymeshDartCurveTreeCommonCompressedLeafValue',
        { point: leaf },
      ),
    },
  });

export const included = (events: ReturnType<typeof fakeRecord>[]) => ({
  txHash: '0x01',
  blockHash: BLOCK,
  blockNumber: 9,
  txIndex: 1,
  events,
});
