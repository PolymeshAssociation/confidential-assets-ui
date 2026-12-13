import { stubLocalStorage } from '@/test/memoryStorage';
import type { AccountAssetStateRecord } from '@/types/asset';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adoptLegacyAccountAssetState,
  bindStateChain,
  deleteAccountAssetState,
  deleteAccountAssetStatesOfAccount,
  getAccountAssetState,
  listAccountAssetStates,
  listLegacyAccountAssetStates,
  saveAccountAssetState,
} from '../assetStorage';
import { accountStateKey, legacyAccountStateKey } from '../keys';

const G1 = '0x' + 'a1'.repeat(32);
const G2 = '0x' + 'a2'.repeat(32);
const A = '0x' + '11'.repeat(32);
const B = '0x' + '22'.repeat(32);

function record(
  account: string,
  assetId: string,
  stateBytes = 'AA==',
): AccountAssetStateRecord {
  return {
    version: 1,
    accountPublicKey: account,
    assetId,
    stateBytes,
    leafIndex: '3',
    updatedAt: 1,
  };
}

let storage: Storage;

beforeEach(() => {
  storage = stubLocalStorage();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  bindStateChain(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('account asset states, per network', () => {
  it('with no network bound: nothing is read, and a save throws', () => {
    storage.setItem(
      accountStateKey(G1, A, '7'),
      JSON.stringify(record(A, '7')),
    );
    expect(getAccountAssetState(A, '7')).toBeNull();
    expect(listAccountAssetStates(A)).toEqual([]);
    expect(() => saveAccountAssetState(record(A, '7'))).toThrow();
    expect(deleteAccountAssetState(A, '7')).toBe(false);
    expect(storage.getItem(accountStateKey(G1, A, '7'))).not.toBeNull();
  });

  it("reads and writes only the bound network's records", () => {
    bindStateChain(G1);
    saveAccountAssetState(record(A, '7', 'AQ=='));
    expect(storage.getItem(accountStateKey(G1, A, '7'))).not.toBeNull();

    bindStateChain(G2);
    expect(getAccountAssetState(A, '7')).toBeNull();
    expect(listAccountAssetStates(A)).toEqual([]);
    saveAccountAssetState(record(A, '7', 'Ag=='));
    deleteAccountAssetState(A, '7');

    bindStateChain(G1);
    expect(getAccountAssetState(A, '7')?.stateBytes).toBe('AQ==');
    expect(listAccountAssetStates(A).map((r) => r.stateBytes)).toEqual([
      'AQ==',
    ]);
  });

  it('the genesis hash is matched whatever its case', () => {
    bindStateChain('0x' + 'A1'.repeat(32));
    saveAccountAssetState(record(A, '7'));
    bindStateChain(G1);
    expect(getAccountAssetState(A, '7')).not.toBeNull();
  });

  it("key deletion removes the account's states on every network, and its legacy ones", () => {
    for (const g of [G1, G2]) {
      bindStateChain(g);
      for (const r of [record(A, '7'), record(A, '8'), record(B, '7')]) {
        saveAccountAssetState(r);
      }
    }
    storage.setItem(
      legacyAccountStateKey(A, '7'),
      JSON.stringify(record(A, '7')),
    );
    storage.setItem(
      legacyAccountStateKey(B, '7'),
      JSON.stringify(record(B, '7')),
    );

    expect(deleteAccountAssetStatesOfAccount(A)).toBe(5);

    for (const g of [G1, G2]) {
      bindStateChain(g);
      expect(listAccountAssetStates(A)).toEqual([]);
      expect(listAccountAssetStates(B)).toHaveLength(1);
    }
    expect(listLegacyAccountAssetStates().map((l) => l.key)).toEqual([
      legacyAccountStateKey(B, '7'),
    ]);
  });
});

describe('legacy account asset states', () => {
  it('lists records under a key with no genesis hash, nothing else', () => {
    bindStateChain(G1);
    saveAccountAssetState(record(A, '7'));
    const raw = JSON.stringify(record(B, '9'));
    storage.setItem(legacyAccountStateKey(B, '9'), raw);
    // Not under its own record's key: skipped.
    storage.setItem(
      legacyAccountStateKey(A, '1'),
      JSON.stringify(record(A, '2')),
    );
    storage.setItem(legacyAccountStateKey(A, '3'), 'not json');
    expect(listLegacyAccountAssetStates()).toEqual([
      { key: legacyAccountStateKey(B, '9'), raw, record: record(B, '9') },
    ]);
  });

  it('adopting copies the record to the network key, then removes the legacy copy', () => {
    const raw = JSON.stringify(record(A, '7'));
    storage.setItem(legacyAccountStateKey(A, '7'), raw);
    const [legacy] = listLegacyAccountAssetStates();
    expect(adoptLegacyAccountAssetState(G1, legacy)).toBe('adopted');
    expect(storage.getItem(accountStateKey(G1, A, '7'))).toBe(raw);
    expect(storage.getItem(legacyAccountStateKey(A, '7'))).toBeNull();
  });

  it('never overwrites a record the network key already holds', () => {
    bindStateChain(G1);
    saveAccountAssetState(record(A, '7', 'AQ=='));
    const raw = JSON.stringify(record(A, '7'));
    storage.setItem(legacyAccountStateKey(A, '7'), raw);
    const [legacy] = listLegacyAccountAssetStates();
    expect(adoptLegacyAccountAssetState(G1, legacy)).toBe('kept');
    expect(getAccountAssetState(A, '7')?.stateBytes).toBe('AQ==');
    expect(storage.getItem(legacyAccountStateKey(A, '7'))).toBe(raw);
  });

  it('keeps a legacy record that changed since it was listed', () => {
    storage.setItem(
      legacyAccountStateKey(A, '7'),
      JSON.stringify(record(A, '7')),
    );
    const [legacy] = listLegacyAccountAssetStates();
    const changed = JSON.stringify(record(A, '7', 'AQ=='));
    storage.setItem(legacyAccountStateKey(A, '7'), changed);
    expect(adoptLegacyAccountAssetState(G1, legacy)).toBe('kept');
    expect(storage.getItem(accountStateKey(G1, A, '7'))).toBeNull();
    expect(storage.getItem(legacyAccountStateKey(A, '7'))).toBe(changed);
  });

  it('keeps the legacy copy when the network copy cannot be written', () => {
    const raw = JSON.stringify(record(A, '7'));
    storage.setItem(legacyAccountStateKey(A, '7'), raw);
    const [legacy] = listLegacyAccountAssetStates();
    vi.spyOn(storage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(() => adoptLegacyAccountAssetState(G1, legacy)).toThrow();
    expect(storage.getItem(legacyAccountStateKey(A, '7'))).toBe(raw);
  });
});
