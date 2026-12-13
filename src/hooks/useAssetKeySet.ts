/**
 * An asset's key set (`queryAssetKeySet`), read when `assetId` is set (the edit modal opens) and
 * on `retry`. A failed read is `failed`, never an empty key set.
 */

import { useChainLookup } from '@/hooks/useChainLookup';
import type { AssetKeySet } from '@/services/confidential/assetKeys';
import { queryAssetKeySet } from '@/services/confidential/assetKeys';
import type { RoleLookup } from '@/types/lookup';

export function useAssetKeySet(assetId: string | null): {
  lookup: RoleLookup<AssetKeySet>;
  retry: () => void;
} {
  const { lookup, retry } = useChainLookup(
    assetId === null ? null : (api) => queryAssetKeySet(api, assetId),
    assetId ?? '',
    'Asset keys',
  );
  return { lookup, retry };
}
