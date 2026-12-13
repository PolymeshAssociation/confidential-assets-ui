/** Filtering and sorting of the Held and Created asset lists. */

import type { AssetDetails } from '@/types/asset';
import { compareBigInt, directed, type SortDirection } from '@/utils/sort';

export type AssetSortField =
  | 'name'
  | 'symbol'
  | 'balance'
  | 'totalSupply'
  | 'type';

/** The type filter's name for an asset whose metadata sets no type. */
export const NO_TYPE = 'No type';

/** The type an asset is filtered by. */
function typeOf(asset: AssetDetails): string {
  return asset.metadata?.assetType || NO_TYPE;
}

/** The types of `assets`, sorted, for the type filter. */
export function assetTypesOf(assets: readonly AssetDetails[]): string[] {
  return Array.from(new Set(assets.map(typeOf))).sort();
}

export interface AssetFilters {
  /** Types to keep (`NO_TYPE` for assets without one); empty keeps every type. */
  types: readonly string[];
  /** Drop zero balances. A balance that couldn't be read is not a zero balance. */
  hideZeroBalances?: boolean;
}

export function filterAssets(
  assets: readonly AssetDetails[],
  { types, hideZeroBalances = false }: AssetFilters,
): AssetDetails[] {
  return assets.filter(
    (asset) =>
      (!hideZeroBalances || asset.balance !== '0') &&
      (types.length === 0 || types.includes(typeOf(asset))),
  );
}

/** A sorted copy. Balances and supplies are u64 strings, compared as bigint; a missing one is 0. */
export function sortAssets(
  assets: readonly AssetDetails[],
  field: AssetSortField,
  direction: SortDirection,
): AssetDetails[] {
  const compare = (a: AssetDetails, b: AssetDetails): number => {
    switch (field) {
      case 'name':
        return (a.name || '').localeCompare(b.name || '');
      case 'symbol':
        return (a.symbol || '').localeCompare(b.symbol || '');
      case 'balance':
        return compareBigInt(
          BigInt(a.balance || '0'),
          BigInt(b.balance || '0'),
        );
      case 'totalSupply':
        return compareBigInt(
          BigInt(a.totalSupply || '0'),
          BigInt(b.totalSupply || '0'),
        );
      case 'type':
        return (a.metadata?.assetType || '').localeCompare(
          b.metadata?.assetType || '',
        );
    }
  };
  return [...assets].sort((a, b) => directed(compare(a, b), direction));
}
