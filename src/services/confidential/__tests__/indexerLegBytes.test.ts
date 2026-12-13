import settlement from '@/services/indexer/__tests__/fixtures/settlement-legs-finalized.json';
import { SettlementLegEncrypted } from '@polymesh/dart-wasm';
import { describe, expect, it } from 'vitest';
import { legBytesFromIndexerHex } from '../indexerLegBytes';

const hex = settlement.data.confidentialSettlement.legs.nodes[0].encryptedData;

describe('legBytesFromIndexerHex', () => {
  it('adds the compact length prefix the library and the worker expect', () => {
    const bytes = legBytesFromIndexerHex(hex);
    const payload = (hex.length - 2) / 2;
    // A payload of 64 to 16383 bytes has a two-byte compact prefix.
    expect(bytes.length).toBe(payload + 2);
    const fromBytes = SettlementLegEncrypted.fromBytes(bytes);
    const fromBare = SettlementLegEncrypted.fromBareHex(hex);
    try {
      expect(fromBytes.toHex()).toBe(fromBare.toHex());
    } finally {
      fromBytes.free();
      fromBare.free();
    }
  });

  it('refuses what is not hex', () => {
    expect(() => legBytesFromIndexerHex('0xzz')).toThrow();
    expect(() => legBytesFromIndexerHex('not hex')).toThrow();
    expect(() => legBytesFromIndexerHex('0x')).toThrow();
  });
});
