import { describe, expect, it } from 'vitest';
import {
  OVERSIGHT_MAX_AMOUNT_PREFIX,
  OVERSIGHT_SCAN_PREFIX,
  SELECTED_KEY_STORAGE_KEY,
  TRANSFER_SCAN_PREFIX,
  accountScopedKey,
  accountStateKey,
  accountStatesPrefix,
  draftKey,
  draftsPrefix,
  isAccountStateKeyOf,
  keyRecordKey,
  legacyAccountStateKey,
  registrationLeafKey,
  settlementKey,
  settlementsPrefix,
} from '../keys';

// Existing browsers hold data under these strings: a change orphans it (no migration).
const G = '0xGEN';
const A = '0xACC';

describe('storage keys', () => {
  it('key record', () => {
    expect(keyRecordKey(A)).toBe('polymesh_confidential_key_0xACC');
  });

  it('account asset state: genesis lower-cased', () => {
    expect(accountStateKey(G, A, '7')).toBe(
      'polymesh_account_asset_state_0xgen_0xACC_7',
    );
    expect(accountStatesPrefix(G, A)).toBe(
      'polymesh_account_asset_state_0xgen_0xACC_',
    );
  });

  it('account asset state of earlier builds: no genesis hash', () => {
    expect(legacyAccountStateKey(A, '7')).toBe(
      'polymesh_account_asset_state_0xACC_7',
    );
  });

  it("an account's state keys, on every network and legacy", () => {
    expect(isAccountStateKeyOf(accountStateKey(G, A, '7'), A)).toBe(true);
    expect(isAccountStateKeyOf(legacyAccountStateKey(A, '7'), A)).toBe(true);
    expect(isAccountStateKeyOf(accountStateKey(G, '0xB', '7'), A)).toBe(false);
    expect(isAccountStateKeyOf(legacyAccountStateKey('0xB', '7'), A)).toBe(
      false,
    );
    // An account whose key starts with A's.
    expect(isAccountStateKeyOf(accountStateKey(G, `${A}D`, '7'), A)).toBe(
      false,
    );
    expect(isAccountStateKeyOf(legacyAccountStateKey(`${A}D`, '7'), A)).toBe(
      false,
    );
    expect(isAccountStateKeyOf(`polymesh_settlement_${G}_${A}_7`, A)).toBe(
      false,
    );
  });

  it('settlement', () => {
    expect(settlementKey(G, A, '0xREF')).toBe(
      'polymesh_settlement_0xGEN_0xACC_0xREF',
    );
    expect(settlementsPrefix(G, A)).toBe('polymesh_settlement_0xGEN_0xACC_');
  });

  it('draft: genesis and reference lower-cased', () => {
    expect(draftKey(G, '0xREF')).toBe('polymesh_settlement_draft_0xgen_0xref');
    expect(draftsPrefix(G)).toBe('polymesh_settlement_draft_0xgen_');
  });

  it('transfer scan, oversight scan, oversight max amount', () => {
    expect(accountScopedKey(TRANSFER_SCAN_PREFIX, G, A)).toBe(
      'polymesh_transfer_scan_0xGEN_0xACC',
    );
    expect(accountScopedKey(OVERSIGHT_SCAN_PREFIX, G, A)).toBe(
      'polymesh_oversight_scan_0xGEN_0xACC',
    );
    expect(accountScopedKey(OVERSIGHT_MAX_AMOUNT_PREFIX, G, A)).toBe(
      'polymesh_oversight_max_amount_0xGEN_0xACC',
    );
  });

  it('registration leaf: asset ID before the account', () => {
    expect(registrationLeafKey(G, A, '7')).toBe(
      'polymesh_registration_leaf_0xGEN_7_0xACC',
    );
  });

  it('selected key', () => {
    expect(SELECTED_KEY_STORAGE_KEY).toBe('polymesh_selected_key_pubkey');
  });
});
