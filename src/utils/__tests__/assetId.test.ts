import { describe, expect, it } from 'vitest';
import { MAX_ASSET_ID, isAssetId, parseAssetId } from '../assetId';

describe('isAssetId', () => {
  it('accepts decimal u32 values', () => {
    expect(isAssetId('0')).toBe(true);
    expect(isAssetId('12')).toBe(true);
    expect(isAssetId(String(MAX_ASSET_ID))).toBe(true);
  });

  it('refuses anything else, without trimming', () => {
    for (const bad of ['', ' 12', '-1', '1.5', 'abc', '4294967296', '0x10']) {
      expect(isAssetId(bad)).toBe(false);
    }
  });
});

describe('parseAssetId', () => {
  it('reads a trimmed decimal string or an integer number', () => {
    expect(parseAssetId(' 12 ')).toBe(12);
    expect(parseAssetId(7)).toBe(7);
    expect(parseAssetId(String(MAX_ASSET_ID))).toBe(MAX_ASSET_ID);
  });

  it('throws its message for anything else', () => {
    for (const bad of ['', '-1', '1.5', 'abc', '4294967296', '0x10']) {
      expect(() => parseAssetId(bad)).toThrow(`Invalid asset ID: ${bad}`);
    }
    expect(() => parseAssetId(-1)).toThrow(/Invalid asset ID/);
    expect(() => parseAssetId(1.5)).toThrow(/Invalid asset ID/);
  });
});
