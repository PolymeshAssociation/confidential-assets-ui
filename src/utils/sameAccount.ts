import { u8aEq } from '@polkadot/util';
import { decodeAddress } from '@polkadot/util-crypto';

/** The 32-byte account ID of an SS58 address (any network prefix) or `0x` hex, or null. */
function accountId(address: string): Uint8Array | null {
  try {
    return decodeAddress(address);
  } catch {
    return null;
  }
}

/**
 * True when `a` and `b` name the same account: SS58 addresses under any network prefix, or the
 * account ID as `0x` hex. False when either does not decode.
 */
export function sameAccount(a: string, b: string): boolean {
  const idA = accountId(a);
  const idB = accountId(b);
  return idA !== null && idB !== null && u8aEq(idA, idB);
}
