import { stubLocalStorage } from '@/test/memoryStorage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteAccountData } from '../accountData';
import {
  bindStateChain,
  getAccountAssetState,
  listLegacyAccountAssetStates,
  saveAccountAssetState,
} from '../assetStorage';
import { loadScan, saveScan } from '../inboxStorage';
import { legacyAccountStateKey } from '../keys';
import {
  DEFAULT_MAX_AMOUNT_SETTING,
  loadMaxAmountSetting,
  saveMaxAmountSetting,
  subscribeMaxAmountSettings,
} from '../oversightSettings';
import { loadOversightScan, saveOversightScan } from '../oversightStorage';
import {
  loadRegistrationLeaf,
  saveRegistrationLeaf,
} from '../registrationLeafStorage';
import { getSettlement, saveSettlement } from '../settlementStorage';

const A = '0x' + '11'.repeat(32);
const B = '0x' + '22'.repeat(32);
const NETWORKS = ['0x' + 'g1'.repeat(32), '0x' + 'g2'.repeat(32)];
const REF = '0x' + '77'.repeat(32);

function saveAll(account: string) {
  for (const g of NETWORKS) {
    saveScan(g, account, { version: 1, cursor: null, scannedAt: 1, legs: [] });
    saveOversightScan(g, account, {
      version: 1,
      cursor: null,
      scannedAt: 1,
      legs: [],
    });
    saveMaxAmountSetting(g, account, { mode: 'custom', custom: '5' });
    saveRegistrationLeaf(g, account, '7', 3n);
    saveSettlement({
      version: 1,
      settlementId: REF,
      accountPublicKey: account,
      genesisHash: g,
      roles: ['sender'],
      createdAt: 1,
    });
  }
  for (const g of NETWORKS) {
    bindStateChain(g);
    for (const assetId of ['7', '8']) {
      saveAccountAssetState(stateOf(account, assetId));
    }
  }
  bindStateChain(null);
  // Saved by a build before states were kept per network.
  localStorage.setItem(
    legacyAccountStateKey(account, '9'),
    JSON.stringify(stateOf(account, '9')),
  );
}

function stateOf(account: string, assetId: string) {
  return {
    version: 1 as const,
    accountPublicKey: account,
    assetId,
    stateBytes: 'AA==',
    leafIndex: null,
    updatedAt: 1,
  };
}

describe('deleteAccountData', () => {
  beforeEach(() => {
    stubLocalStorage();
  });
  afterEach(() => {
    bindStateChain(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("removes the account's per-account records on every network, nothing else", () => {
    saveAll(A);
    saveAll(B);
    const changed = vi.fn();
    const unsubscribe = subscribeMaxAmountSettings(changed);
    deleteAccountData(A);
    unsubscribe();
    expect(changed).toHaveBeenCalledTimes(1);
    for (const g of NETWORKS) {
      expect(loadScan(g, A)).toBeNull();
      expect(loadOversightScan(g, A)).toBeNull();
      expect(loadMaxAmountSetting(g, A)).toEqual(DEFAULT_MAX_AMOUNT_SETTING);
      expect(loadRegistrationLeaf(g, A, '7')).toBeNull();
      // Settlement records are left.
      expect(getSettlement(REF, A, g)).not.toBeNull();

      expect(loadScan(g, B)).not.toBeNull();
      expect(loadOversightScan(g, B)).not.toBeNull();
      expect(loadMaxAmountSetting(g, B)).toEqual({
        mode: 'custom',
        custom: '5',
      });
      expect(loadRegistrationLeaf(g, B, '7')).toBe(3n);
    }
    for (const g of NETWORKS) {
      bindStateChain(g);
      expect(getAccountAssetState(A, '7')).toBeNull();
      expect(getAccountAssetState(A, '8')).toBeNull();
      expect(getAccountAssetState(B, '7')).not.toBeNull();
      expect(getAccountAssetState(B, '8')).not.toBeNull();
    }
    expect(listLegacyAccountAssetStates().map((l) => l.key)).toEqual([
      legacyAccountStateKey(B, '9'),
    ]);
  });
});
