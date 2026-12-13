/**
 * Data saved by earlier builds stays readable: each store reads a record written under the key
 * and in the format browsers already hold, and writes the same key and bytes again. The literals
 * here are what the stores wrote before they shared `keys.ts` and `localStore.ts`.
 */

import { DRAFT_TYPE } from '@/services/confidential/settlement/draftFormat';
import { stubLocalStorage } from '@/test/memoryStorage';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { SettlementRecord } from '@/types/settlement';
import type { ConfidentialKeyRecordV2 } from '@/types/storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bindStateChain,
  getAccountAssetState,
  listAccountAssetStates,
  listLegacyAccountAssetStates,
  saveAccountAssetState,
} from '../assetStorage';
import type { SettlementDraftRecord } from '../draftStorage';
import {
  getDraftRecord,
  listDraftRecords,
  serializeDraftRecord,
} from '../draftStorage';
import { loadScan, saveScan } from '../inboxStorage';
import { getKey, listKeys, saveKey } from '../keyStorage';
import {
  loadMaxAmountSetting,
  saveMaxAmountSetting,
} from '../oversightSettings';
import { loadOversightScan, saveOversightScan } from '../oversightStorage';
import {
  loadRegistrationLeaf,
  saveRegistrationLeaf,
} from '../registrationLeafStorage';
import {
  getSettlement,
  listSettlementsByAccount,
  saveSettlement,
} from '../settlementStorage';

const G = '0x' + 'ab'.repeat(32);
const A = '0x' + '11'.repeat(32);
const E = '0x' + '22'.repeat(32);
const REF = '0x' + '77'.repeat(32);

let storage: Storage;

beforeEach(() => {
  storage = stubLocalStorage();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  bindStateChain(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Reads `raw` stored under `key`, and checks that saving it again writes the same bytes. */
function expectSameBytesAfterSave(key: string, raw: string, save: () => void) {
  storage.removeItem(key);
  save();
  expect(storage.getItem(key)).toBe(raw);
}

describe('records saved by earlier builds', () => {
  it('key record', () => {
    const key = `polymesh_confidential_key_${A}`;
    const raw = `{"version":2,"name":"Alice","public":{"account":"${A}","encryption":"${E}"},"keyFile":"{\\"type\\":\\"dart-key-file\\"}","account":0,"metadata":{"created":1765000000000}}`;
    storage.setItem(key, raw);
    const record = getKey(A) as ConfidentialKeyRecordV2;
    expect(record).toEqual(JSON.parse(raw));
    expect(listKeys()).toEqual([record]);
    expectSameBytesAfterSave(key, raw, () => saveKey(record));
  });

  it('account asset state (no genesis hash in the key): left for the migration', () => {
    const key = `polymesh_account_asset_state_${A}_7`;
    const raw = `{"version":1,"accountPublicKey":"${A}","assetId":"7","stateBytes":"RFdBUw==","leafIndex":"12","updatedAt":1700000000000,"pendingUnknown":true}`;
    storage.setItem(key, raw);
    bindStateChain(G);
    // Not read on a chain until `migrateLegacyAccountStates` checked it against that chain.
    expect(getAccountAssetState(A, '7')).toBeNull();
    expect(listAccountAssetStates(A)).toEqual([]);
    expect(listLegacyAccountAssetStates()).toEqual([
      { key, raw, record: JSON.parse(raw) },
    ]);
    expect(storage.getItem(key)).toBe(raw);
  });

  it('account asset state (genesis hash in the key)', () => {
    const key = `polymesh_account_asset_state_${G}_${A}_7`;
    const raw = `{"version":1,"accountPublicKey":"${A}","assetId":"7","stateBytes":"RFdBUw==","leafIndex":"12","updatedAt":1700000000000,"pendingUnknown":true}`;
    storage.setItem(key, raw);
    bindStateChain(G);
    const record = getAccountAssetState(A, '7') as AccountAssetStateRecord;
    expect(record).toEqual(JSON.parse(raw));
    expect(listAccountAssetStates(A)).toEqual([record]);
    expectSameBytesAfterSave(key, raw, () => saveAccountAssetState(record));
  });

  it('settlement record', () => {
    const key = `polymesh_settlement_${G}_${A}_${REF}`;
    const raw = `{"version":1,"settlementId":"${REF}","accountPublicKey":"${A}","genesisHash":"${G}","roles":["sender","mediator"],"createdAt":1700000000000,"outcomeUnknown":true}`;
    storage.setItem(key, raw);
    const record = getSettlement(REF, A, G) as SettlementRecord;
    expect(record).toEqual(JSON.parse(raw));
    expect(listSettlementsByAccount(A, G)).toEqual([record]);
    expectSameBytesAfterSave(key, raw, () => saveSettlement(record));
  });

  it('settlement draft (key lower-cased; found from an upper-case reference)', () => {
    const record: SettlementDraftRecord = {
      version: 1,
      draft: {
        type: DRAFT_TYPE,
        version: 1,
        genesisHash: G,
        submitter: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        settlementRef: REF,
        settlementProof: '0xaa',
        legCount: 1,
        rootBlock: 5,
        createdAt: 10,
      },
      received: [],
      answers: [],
      savedAt: 1,
    };
    storage.setItem(
      `polymesh_settlement_draft_${G}_${REF}`,
      serializeDraftRecord(record),
    );
    expect(getDraftRecord(G.toUpperCase(), REF.toUpperCase())).toEqual(record);
    expect(listDraftRecords(G)).toEqual([record]);
  });

  it('transfer scan', () => {
    const key = `polymesh_transfer_scan_${G}_${A}`;
    const raw = `{"version":1,"cursor":"0000007427/0000000002","scannedAt":1797028000000,"legs":[{"settlementId":"${REF}","legId":1,"roles":["sender","mediator"],"mediatorIndex":2}]}`;
    storage.setItem(key, raw);
    const scan = loadScan(G, A);
    expect(scan).toEqual(JSON.parse(raw));
    expectSameBytesAfterSave(key, raw, () => saveScan(G, A, scan!));
  });

  it('oversight scan', () => {
    const key = `polymesh_oversight_scan_${G}_${A}`;
    const raw = `{"version":1,"cursor":null,"scannedAt":1797028000000,"legs":[{"settlementId":"${REF}","legId":0,"role":"mediator","roleIndex":1}]}`;
    storage.setItem(key, raw);
    const scan = loadOversightScan(G, A);
    expect(scan).toEqual(JSON.parse(raw));
    expectSameBytesAfterSave(key, raw, () => saveOversightScan(G, A, scan!));
  });

  it('oversight max amount', () => {
    const key = `polymesh_oversight_max_amount_${G}_${A}`;
    const raw = '{"mode":"custom","custom":"42"}';
    storage.setItem(key, raw);
    const setting = loadMaxAmountSetting(G, A);
    expect(setting).toEqual({ mode: 'custom', custom: '42' });
    expectSameBytesAfterSave(key, raw, () =>
      saveMaxAmountSetting(G, A, setting),
    );
  });

  it('registration leaf: a bare decimal string, asset ID before the account', () => {
    const key = `polymesh_registration_leaf_${G}_7_${A}`;
    const raw = '18446744073709551615';
    storage.setItem(key, raw);
    expect(loadRegistrationLeaf(G, A, '7')).toBe(18446744073709551615n);
    expectSameBytesAfterSave(key, raw, () =>
      saveRegistrationLeaf(G, A, '7', 18446744073709551615n),
    );
  });
});
