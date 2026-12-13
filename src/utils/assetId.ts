/**
 * Asset IDs: decimal u32 values, as the chain and the library take them.
 */

/** The largest asset ID, 2^32 - 1. */
export const MAX_ASSET_ID = 0xffff_ffff;

/** True for a decimal u32 written without sign, spaces or `0x`. */
export function isAssetId(value: string): boolean {
  return /^\d+$/.test(value) && Number(value) <= MAX_ASSET_ID;
}

/**
 * The asset ID as the library takes it: an integer `number` from 0 to 2^32 - 1.
 * @throws Error for anything else
 */
export function parseAssetId(assetId: string | number): number {
  const id = typeof assetId === 'number' ? assetId : Number(assetId.trim());
  if (
    !Number.isInteger(id) ||
    id < 0 ||
    id > MAX_ASSET_ID ||
    (typeof assetId === 'string' && !/^\d+$/.test(assetId.trim()))
  ) {
    throw new Error(`Invalid asset ID: ${String(assetId)}`);
  }
  return id;
}
