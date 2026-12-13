import { describe, expect, it } from 'vitest';
import {
  isKeyRecordV2,
  isLegacyKeyRecord,
  isStoredKeyRecord,
} from '../keyValidation';

// A record as the pre-v1 UI stored it (values shortened).
const legacyRecord = {
  version: 1,
  name: 'Old key',
  public: {
    account: '0x' + '11'.repeat(32),
    encryption: '0x' + '22'.repeat(32),
  },
  private: {
    format: 'seed-hex',
    encryption: 'scrypt-xsalsa20-poly1305',
    kdf: {
      function: 'scrypt',
      params: { N: 32768, p: 1, r: 8 },
      salt: 'c2FsdA==',
    },
    cipher: { algorithm: 'xsalsa20-poly1305', nonce: 'bm9uY2U=' },
    data: 'ZGF0YQ==',
  },
  metadata: { created: 1700000000000 },
};

const v2Record = {
  version: 2,
  name: 'New key',
  public: {
    account: '0x' + '33'.repeat(32),
    encryption: '0x' + '44'.repeat(32),
  },
  keyFile: '{"type":"dart-key-file"}',
  account: 0,
  metadata: { created: 1765000000000 },
};

describe('isLegacyKeyRecord', () => {
  it('detects a version 1 seed-hex record', () => {
    expect(isLegacyKeyRecord(legacyRecord)).toBe(true);
  });

  it('is false for a v2 record and for junk', () => {
    expect(isLegacyKeyRecord(v2Record)).toBe(false);
    expect(isLegacyKeyRecord(null)).toBe(false);
    expect(isLegacyKeyRecord({ version: 1 })).toBe(false);
  });
});

describe('isKeyRecordV2', () => {
  it('accepts a v2 record, with or without an account index', () => {
    expect(isKeyRecordV2(v2Record)).toBe(true);
    expect(isKeyRecordV2({ ...v2Record, account: null })).toBe(true);
  });

  it('rejects a legacy record and a v2 record without a key file', () => {
    expect(isKeyRecordV2(legacyRecord)).toBe(false);
    expect(isKeyRecordV2({ ...v2Record, keyFile: undefined })).toBe(false);
  });
});

describe('isStoredKeyRecord', () => {
  it('accepts both kinds', () => {
    expect(isStoredKeyRecord(legacyRecord)).toBe(true);
    expect(isStoredKeyRecord(v2Record)).toBe(true);
    expect(isStoredKeyRecord({})).toBe(false);
  });
});
