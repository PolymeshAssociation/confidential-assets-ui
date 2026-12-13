/**
 * An asset's freeze state and leaf (`queryAssetFreeze`), read when `assetId` is set (the freeze
 * modal opens) and on `retry`. A failed read is `failed`, never "not frozen".
 */

import { useChainLookup } from '@/hooks/useChainLookup';
import type { AssetFreezeState } from '@/services/confidential/setAssetFrozen';
import { queryAssetFreeze } from '@/services/confidential/setAssetFrozen';
import type { RoleLookup } from '@/types/lookup';

export function useAssetFreeze(assetId: string | null): {
  lookup: RoleLookup<AssetFreezeState>;
  retry: () => void;
} {
  const { lookup, retry } = useChainLookup(
    assetId === null ? null : (api) => queryAssetFreeze(api, assetId),
    assetId ?? '',
    'Asset freeze',
  );
  return { lookup, retry };
}
