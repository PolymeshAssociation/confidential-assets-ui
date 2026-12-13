/**
 * The mediators of each asset given (`queryAssetMediators`), read when the set of assets changes
 * and on `retry`. A failed read is `failed`, never an empty list.
 */

import { useChainLookup } from '@/hooks/useChainLookup';
import type { AssetMediator } from '@/services/confidential/assetKeys';
import { queryAssetMediators } from '@/services/confidential/assetKeys';
import type { RoleLookup } from '@/types/lookup';

export function useAssetMediators(assetIds: readonly string[]): {
  lookup: RoleLookup<ReadonlyMap<string, AssetMediator[]>>;
  retry: () => void;
} {
  const ids = [...new Set(assetIds)].sort();
  const { lookup, retry } = useChainLookup(
    ids.length === 0
      ? null
      : async (api) =>
          new Map(
            await Promise.all(
              ids.map(
                async (id) => [id, await queryAssetMediators(api, id)] as const,
              ),
            ),
          ),
    ids.join(','),
    'Asset mediators',
  );
  return { lookup, retry };
}
