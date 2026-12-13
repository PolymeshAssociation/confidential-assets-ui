import { stubLocalStorage } from '@/test/memoryStorage';
import type { ConfidentialKeyRecordV2 } from '@/types/storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isConfirmedUnregistered,
  mergeRegistration,
  readConfidentialKeys,
  savedSelection,
  sortKeysForDisplay,
} from '../keyList';
import type { ConfidentialKey } from '../types';

const record = (account: string, name: string): ConfidentialKeyRecordV2 => ({
  version: 2,
  name,
  public: { account, encryption: '0x' + 'ee'.repeat(32) },
  keyFile: '{}',
  account: 0,
  metadata: { created: 1 },
});

const A = '0x' + 'aa'.repeat(32);
const B = '0x' + 'bb'.repeat(32);

describe('readConfidentialKeys', () => {
  beforeEach(() => {
    stubLocalStorage();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the stored keys synchronously, so a saved selection restores on the first render', () => {
    localStorage.setItem(
      `polymesh_confidential_key_${A}`,
      JSON.stringify(record(A, 'Issuer')),
    );
    localStorage.setItem('polymesh_selected_key_pubkey', A);

    const keys = readConfidentialKeys();
    expect(keys.map((k) => [k.alias, k.publicKey, k.legacy])).toEqual([
      ['Issuer', A, false],
    ]);
    const { key, stale } = savedSelection(
      localStorage.getItem('polymesh_selected_key_pubkey'),
      keys,
    );
    expect(stale).toBe(false);
    expect(key?.publicKey).toBe(A);
  });

  it('keeps the registration status already known for a key', () => {
    localStorage.setItem(
      `polymesh_confidential_key_${A}`,
      JSON.stringify(record(A, 'Issuer')),
    );
    const [first] = readConfidentialKeys();
    const [again] = readConfidentialKeys([{ ...first, registeredDid: '0x01' }]);
    expect(again.registeredDid).toBe('0x01');
  });

  it('keeps a failed registration lookup marked as failed', () => {
    localStorage.setItem(
      `polymesh_confidential_key_${A}`,
      JSON.stringify(record(A, 'Issuer')),
    );
    const [first] = readConfidentialKeys();
    expect(first.registrationCheckFailed).toBeUndefined();
    const [again] = readConfidentialKeys([
      { ...first, registeredDid: null, registrationCheckFailed: true },
    ]);
    expect(again.registeredDid).toBeNull();
    expect(again.registrationCheckFailed).toBe(true);
    expect(isConfirmedUnregistered(again)).toBe(false);
  });
});

describe('savedSelection', () => {
  const key = (publicKey: string, legacy = false): ConfidentialKey => ({
    alias: publicKey.slice(0, 6),
    publicKey,
    encryptionPublicKey: '0x',
    createdAt: 0,
    account: legacy ? null : 0,
    legacy,
  });

  it('restores nothing and forgets nothing without a saved key', () => {
    expect(savedSelection(null, [key(A)])).toEqual({ stale: false });
  });

  it('returns the saved key', () => {
    expect(savedSelection(B, [key(A), key(B)]).key?.publicKey).toBe(B);
  });

  it('marks a saved key that is gone, or legacy, as stale', () => {
    expect(savedSelection(B, [key(A)])).toEqual({ stale: true });
    expect(savedSelection(A, [key(A, true)])).toEqual({ stale: true });
  });
});

describe('sortKeysForDisplay', () => {
  const key = (
    alias: string,
    createdAt: number,
    publicKey: string,
  ): ConfidentialKey => ({
    alias,
    publicKey,
    encryptionPublicKey: '0x',
    createdAt,
    account: 0,
    legacy: false,
  });

  it('sorts by name, case-insensitively and with numbers in natural order', () => {
    const keys = [
      key('receiver', 1, A),
      key('Key 10', 2, A),
      key('Issuer', 3, A),
      key('Key 2', 4, A),
    ];
    expect(sortKeysForDisplay(keys).map((k) => k.alias)).toEqual([
      'Issuer',
      'Key 2',
      'Key 10',
      'receiver',
    ]);
  });

  it('breaks a name tie by creation time, then public key, and leaves the input alone', () => {
    const keys = [key('Same', 2, A), key('Same', 1, B), key('Same', 2, B)];
    const sorted = sortKeysForDisplay(keys);
    expect(sorted.map((k) => [k.createdAt, k.publicKey])).toEqual([
      [1, B],
      [2, A],
      [2, B],
    ]);
    expect(keys[0].publicKey).toBe(A);
  });
});

describe('mergeRegistration', () => {
  const base: ConfidentialKey = {
    alias: 'Same name',
    publicKey: A,
    encryptionPublicKey: '0x',
    createdAt: 0,
    account: 0,
    legacy: false,
  };

  it('sets the status from a successful lookup and clears a past failure', () => {
    const merged = mergeRegistration(
      { ...base, registrationCheckFailed: true },
      [{ publicKey: A, registeredDid: '0xd1d' }],
    );
    expect(merged.registeredDid).toBe('0xd1d');
    expect(merged.registrationCheckFailed).toBe(false);
  });

  it('keeps the known status on a failed lookup, marked as failed, never as unregistered', () => {
    const merged = mergeRegistration({ ...base, registeredDid: '0xd1d' }, [
      { publicKey: A, failed: true },
    ]);
    expect(merged.registeredDid).toBe('0xd1d');
    expect(merged.registrationCheckFailed).toBe(true);
    expect(isConfirmedUnregistered(merged)).toBe(false);

    const unknown = mergeRegistration(base, [{ publicKey: A, failed: true }]);
    expect(unknown.registeredDid).toBeUndefined();
    expect(isConfirmedUnregistered(unknown)).toBe(false);
  });

  it('matches by public key, not by name', () => {
    const other = { ...base, publicKey: B };
    expect(
      mergeRegistration(other, [{ publicKey: A, registeredDid: null }]),
    ).toBe(other);
  });

  it('confirms unregistered only for a successful null lookup', () => {
    const merged = mergeRegistration(base, [
      { publicKey: A, registeredDid: null },
    ]);
    expect(isConfirmedUnregistered(merged)).toBe(true);
  });
});
