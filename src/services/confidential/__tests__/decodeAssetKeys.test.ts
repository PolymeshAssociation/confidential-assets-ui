import { hex32 } from '@/test/hex';
import { polymeshRegistry } from '@/test/polymeshRegistry';
import type { Option } from '@polkadot/types';
import type { PolymeshDartBpAssetAssetKeys } from '@polkadot/types/lookup';
import { describe, expect, it } from 'vitest';
import { auditorKeysOf, decodeAssetKeys, splitAssetKeys } from '../assetKeys';
import { keyHolderRoles } from '../keyHolderAssets';

const registry = polymeshRegistry();
const ENC_A = hex32('a1');
const ENC_M = hex32('c3');
const ACC_M = hex32('d4');
const ACC_X = hex32('e5');

const keysOf = (value: { encKeys: string[]; mediators: string[] } | null) =>
  registry.createType(
    'Option<PolymeshDartBpAssetAssetKeys>',
    value,
  ) as Option<PolymeshDartBpAssetAssetKeys>;

describe('decodeAssetKeys', () => {
  it('the mediators and encryption keys as 0x hex', () => {
    expect(
      decodeAssetKeys(keysOf({ encKeys: [ENC_M, ENC_A], mediators: [ACC_M] })),
    ).toEqual({
      mediators: [ACC_M],
      // A BTreeSet: sorted.
      encKeys: [ENC_A, ENC_M],
    });
  });

  it('empty sets', () => {
    expect(decodeAssetKeys(keysOf({ encKeys: [], mediators: [] }))).toEqual({
      mediators: [],
      encKeys: [],
    });
  });

  it('null when the asset has no keys', () => {
    expect(decodeAssetKeys(keysOf(null))).toBeNull();
  });
});

describe('auditorKeysOf', () => {
  it("drops the mediators' own keys, normalised, in encKeys order", () => {
    expect(
      auditorKeysOf([ENC_M.toUpperCase().replace('0X', '0x'), ENC_A], [ENC_M]),
    ).toEqual([ENC_A]);
    expect(auditorKeysOf([ENC_A, ENC_M], [null])).toEqual([ENC_A, ENC_M]);
    expect(auditorKeysOf([ENC_A], [])).toEqual([ENC_A]);
  });
});

describe('one rule for splitAssetKeys and keyHolderRoles', () => {
  const asset = { assetId: 1, encKeys: [ENC_A, ENC_M], mediators: [ACC_M] };

  it("a mediator's own key is the mediator's; the other keys are auditors'", () => {
    const split = splitAssetKeys(asset.encKeys, asset.mediators, () => ENC_M);
    expect(split.auditors).toEqual([ENC_A]);
    expect(split.mediators).toEqual([
      { accountKey: ACC_M, encryptionKey: ENC_M },
    ]);
    expect(keyHolderRoles([asset], ACC_M, ENC_M)).toEqual([
      { assetId: 1, role: 'mediator' },
    ]);
    expect(keyHolderRoles([asset], ACC_X, ENC_A)).toEqual([
      { assetId: 1, role: 'auditor' },
    ]);
    expect(keyHolderRoles([asset], ACC_X, hex32('ff'))).toEqual([]);
  });
});
