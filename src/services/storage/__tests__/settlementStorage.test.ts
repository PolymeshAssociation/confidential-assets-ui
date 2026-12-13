import type { SettlementRecord } from '@/types/settlement';
import { describe, expect, it, vi } from 'vitest';
import {
  parseSettlementRecord,
  serializeSettlementRecord,
} from '../settlementStorage';

const record: SettlementRecord = {
  version: 1,
  settlementId: '0x' + '12'.repeat(32),
  accountPublicKey: '0x' + '34'.repeat(32),
  genesisHash: '0x' + '56'.repeat(32),
  roles: ['sender', 'mediator'],
  createdAt: 1_700_000_000_000,
};

describe('settlement record (de)serialisation', () => {
  it('round-trips a record', () => {
    expect(parseSettlementRecord(serializeSettlementRecord(record))).toEqual(
      record,
    );
  });

  it('writes a bigint as a decimal string', () => {
    const withBigint = {
      ...record,
      extra: 2n ** 64n - 1n,
    } as unknown as SettlementRecord;
    expect(JSON.parse(serializeSettlementRecord(withBigint)).extra).toBe(
      '18446744073709551615',
    );
  });

  it('drops malformed records with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(parseSettlementRecord('not json')).toBeNull();
      expect(
        parseSettlementRecord(JSON.stringify({ ...record, version: 0 })),
      ).toBeNull();
      expect(
        parseSettlementRecord(
          JSON.stringify({ ...record, settlementId: 'abc' }),
        ),
      ).toBeNull();
      expect(
        parseSettlementRecord(JSON.stringify({ ...record, roles: ['owner'] })),
      ).toBeNull();
      expect(warn).toHaveBeenCalledTimes(4);
    } finally {
      warn.mockRestore();
    }
  });

  it('drops unknown properties', () => {
    expect(
      parseSettlementRecord(
        JSON.stringify({ ...record, encryptedLegs: ['0x00'] }),
      ),
    ).toEqual(record);
  });

  it('keeps the outcome-unknown flag, and drops a false or malformed one', () => {
    const flagged = { ...record, outcomeUnknown: true };
    expect(parseSettlementRecord(serializeSettlementRecord(flagged))).toEqual(
      flagged,
    );
    expect(
      parseSettlementRecord(
        JSON.stringify({ ...record, outcomeUnknown: false }),
      ),
    ).toEqual(record);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(
        parseSettlementRecord(
          JSON.stringify({ ...record, outcomeUnknown: 'y' }),
        ),
      ).toBeNull();
    } finally {
      warn.mockRestore();
    }
  });
});
