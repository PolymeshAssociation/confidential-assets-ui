import type { AssetDetails } from '@/types/asset';
import { describe, expect, it } from 'vitest';
import { NO_TYPE, assetTypesOf, filterAssets, sortAssets } from '../assetList';

const asset = (
  assetId: string,
  name: string,
  extra: { balance?: string; totalSupply?: string; type?: string } = {},
): AssetDetails => {
  const { type, ...rest } = extra;
  return {
    assetId,
    name,
    symbol: name.slice(0, 3).toUpperCase(),
    decimals: 0,
    totalSupply: '0',
    ownerDid: '0xdid',
    mediators: [],
    auditors: [],
    frozen: false,
    fetchedAt: 0,
    ...(type !== undefined ? { metadata: { assetType: type } } : {}),
    ...rest,
  };
};

const BIG = (2n ** 64n - 1n).toString();
const euro = asset('1', 'Euro', {
  balance: '5',
  totalSupply: BIG,
  type: 'Cash',
});
const bond = asset('2', 'Bond', {
  balance: '0',
  totalSupply: '10',
  type: 'Debt',
});
const zinc = asset('3', 'Zinc', { totalSupply: '7' }); // no balance read, no type
const assets = [euro, bond, zinc];
const ids = (list: AssetDetails[]) => list.map((a) => a.assetId);

describe('sortAssets', () => {
  it('sorts by name and symbol both ways, without changing its input', () => {
    expect(ids(sortAssets(assets, 'name', 'asc'))).toEqual(['2', '1', '3']);
    expect(ids(sortAssets(assets, 'symbol', 'desc'))).toEqual(['3', '1', '2']);
    expect(ids(assets)).toEqual(['1', '2', '3']);
  });

  it('sorts balances and supplies as u64, a missing balance as 0', () => {
    expect(ids(sortAssets(assets, 'balance', 'desc'))).toEqual(['1', '2', '3']);
    expect(ids(sortAssets(assets, 'totalSupply', 'asc'))).toEqual([
      '3',
      '2',
      '1',
    ]);
  });

  it('sorts by type, no type first', () => {
    expect(ids(sortAssets(assets, 'type', 'asc'))).toEqual(['3', '1', '2']);
  });
});

describe('filterAssets and assetTypesOf', () => {
  it('lists the types, sorted, with "No type" for an asset without one', () => {
    expect(assetTypesOf(assets)).toEqual(['Cash', 'Debt', NO_TYPE]);
  });

  it('keeps the chosen types; none chosen keeps all', () => {
    expect(ids(filterAssets(assets, { types: [] }))).toEqual(['1', '2', '3']);
    expect(ids(filterAssets(assets, { types: ['Debt', NO_TYPE] }))).toEqual([
      '2',
      '3',
    ]);
  });

  it('hides zero balances but keeps a balance that was not read', () => {
    expect(
      ids(filterAssets(assets, { types: [], hideZeroBalances: true })),
    ).toEqual(['1', '3']);
  });
});
