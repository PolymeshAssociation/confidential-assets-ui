import { u8aToHex } from '@polkadot/util';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { describe, expect, it } from 'vitest';
import { sameAccount } from '../sameAccount';

// Alice and Bob of the dev chain (generic prefix 42).
const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

describe('sameAccount', () => {
  it('is equal for one account under two SS58 prefixes and as hex', () => {
    const polymesh = encodeAddress(ALICE, 12);
    expect(polymesh).not.toBe(ALICE);
    expect(sameAccount(ALICE, polymesh)).toBe(true);
    expect(sameAccount(polymesh, u8aToHex(decodeAddress(ALICE)))).toBe(true);
  });

  it('is false for two accounts', () => {
    expect(sameAccount(ALICE, BOB)).toBe(false);
  });

  it("is false for a string that doesn't decode", () => {
    expect(sameAccount(ALICE, 'not an address')).toBe(false);
    expect(sameAccount('', '')).toBe(false);
  });
});
