/**
 * The bytes of an encrypted leg as the DART worker takes them, from the indexer's hex.
 *
 * The indexer stores a leg's bare payload (polkadot-js `Bytes.toHex()`), without the SCALE
 * compact length prefix; the chain's `settlementLegs(ref, legId).unwrap().toU8a()` and
 * `SettlementLegEncrypted.fromBytes` carry it. This adds the prefix, as the library's
 * `SettlementLegEncrypted.fromBareHex` does on its side.
 */

import { compactAddLength, hexToU8a, isHex } from '@polkadot/util';

export function legBytesFromIndexerHex(hex: string): Uint8Array {
  if (typeof hex !== 'string' || !isHex(hex) || hex.length <= 2) {
    throw new Error('An encrypted leg from the indexer is not hex.');
  }
  return compactAddLength(hexToU8a(hex));
}
