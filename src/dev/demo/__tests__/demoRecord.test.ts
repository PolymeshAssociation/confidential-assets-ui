import { describe, expect, it, vi } from 'vitest';
import type { DemoRecord } from '../demoRecord';
import {
  demoRecordKey,
  emptyRecord,
  parseDemoRecord,
  serializeDemoRecord,
} from '../demoRecord';

const H = (c: string) => `0x${c.repeat(64)}`;

const full: DemoRecord = {
  version: 1,
  anchor: { block: 12, hash: H('a') },
  actors: {
    issuer: {
      address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
      did: H('b'),
      accountPublicKey: H('c'),
    },
  },
  assetId: 3,
  issuanceId: H('d'),
  settlementId: null,
  done: ['mint:3', 'issue:3'],
};

describe('demo record', () => {
  it('round-trips', () => {
    expect(parseDemoRecord(serializeDemoRecord(full))).toEqual(full);
    expect(parseDemoRecord(serializeDemoRecord(emptyRecord()))).toEqual(
      emptyRecord(),
    );
  });

  it('is keyed by the genesis hash, lower case', () => {
    expect(demoRecordKey('0xABC')).toBe('polymesh_demo_0xabc');
  });

  it('reads nothing as null, without a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(parseDemoRecord(null)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it.each([
    ['not JSON', '{'],
    ['another version', JSON.stringify({ ...full, version: 2 })],
    ['an unknown field', JSON.stringify({ ...full, mnemonic: 'x' })],
    [
      'an unknown actor field',
      JSON.stringify({
        ...full,
        actors: { issuer: { ...full.actors.issuer, secret: 'x' } },
      }),
    ],
    [
      'an unknown role',
      JSON.stringify({ ...full, actors: { alice: full.actors.issuer } }),
    ],
    [
      'a bad anchor hash',
      JSON.stringify({ ...full, anchor: { block: 1, hash: '0x12' } }),
    ],
    ['a negative asset ID', JSON.stringify({ ...full, assetId: -1 })],
    ['a bad settlement ID', JSON.stringify({ ...full, settlementId: 'abc' })],
    ['a bad step', JSON.stringify({ ...full, done: ['mint 3; drop'] })],
  ])('drops a record with %s, with a warning', (_why, json) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(parseDemoRecord(json)).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
