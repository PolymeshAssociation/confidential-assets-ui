import { findAccountStateUpdated } from '@/services/transaction/events';
import type { TxOutcome } from '@/services/transaction/outcome';
import {
  accountStateUpdated,
  extrinsicSuccess,
  fakeApi,
} from '@/test/fakeEvents';
import { keysFromMnemonic, newMnemonic } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import { dartErrorMessage } from '@/utils/error';
import { base64Encode } from '@polkadot/util-crypto';
import type { AccountAssetState, AccountKeys } from '@polymesh/dart-wasm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  UNSUPPORTED_STATE_MESSAGE,
  accountStateMessage,
  assertSpendable,
  canRegisterAgain,
  readStoredState,
  restoreAccountAssetState,
  settleOutcome,
  settleRecord,
  stateRecord,
} from '../helpers';
import {
  OUTCOME_PENDING_MESSAGE,
  STALE_STATE_MESSAGE,
  StateNotSpendableError,
  StateStaleError,
} from '../stateErrors';

/**
 * A real account state saved by the v0.1 build (`@polymesh/polymesh-dart-wasm` 0.1.0):
 * `AccountKeys.fromSeed('a9 v0.1 fixture seed').registerAccountAssetProof(7, did)
 * .getAccountAssetState().toBytes()`, base64. It has no `DWAS` version header.
 */
const V01_STATE_BYTES =
  'jx1AzeK/Tqc9Y3qWHHZFnfi6jGwxoBlLX9luH9FT9aZDopFJS8y33yxFdrsKwh2IDVwy8dulkEB5j90dlFI+BwAAAAAAAAAAAAAAAAAAAACA/AGzg13kUtrmtRVW1bsDRy303CeWhbj2B84+oPn2dSAHAAAAgAucbJgccJD6uiTI9/T92+0y2IwfQo2CGNv6pbB0KcImgDJFvIbCrmEO3Cffno10+1ffLPgCHRljXSzOKa/vuX0jgAM00fTXz6ddMPVWPJsds7UCjrSsuaWLBfQ9pgni6bMLgEeR1S39Ks2awiTvcyzOzcA9HThZpKko44wTXeVGyxUVAP//////////';

const C1 = '0x' + 'ab'.repeat(32);

function fakeState() {
  return {
    commitPendingState: vi.fn(),
    discardPendingState: vi.fn(() => true),
  };
}

describe('settleOutcome', () => {
  it('commits on success with the leaf index and commitment', () => {
    const state = fakeState();
    settleOutcome(state, { kind: 'success', leafIndex: 12n, commitment: C1 });
    expect(state.commitPendingState).toHaveBeenCalledWith(12n, C1);
    expect(state.discardPendingState).not.toHaveBeenCalled();
  });

  it('discards when refused', () => {
    const state = fakeState();
    settleOutcome(state, { kind: 'refused' });
    expect(state.discardPendingState).toHaveBeenCalledOnce();
    expect(state.commitPendingState).not.toHaveBeenCalled();
  });

  it('calls neither when unknown', () => {
    const state = fakeState();
    settleOutcome(state, { kind: 'unknown' });
    expect(state.commitPendingState).not.toHaveBeenCalled();
    expect(state.discardPendingState).not.toHaveBeenCalled();
  });
});

describe('assertSpendable', () => {
  const state = (pending: boolean) => ({ hasPendingState: () => pending });

  it('passes a settled state', () => {
    expect(() => assertSpendable({}, state(false))).not.toThrow();
    expect(() =>
      assertSpendable({ pendingUnknown: false }, state(false)),
    ).not.toThrow();
  });

  it('refuses a record whose last outcome is unknown', () => {
    expect(() =>
      assertSpendable({ pendingUnknown: true }, state(false)),
    ).toThrow(StateNotSpendableError);
  });

  it('refuses a state that still holds a pending update', () => {
    expect(() => assertSpendable({}, state(true))).toThrow(
      OUTCOME_PENDING_MESSAGE,
    );
  });
});

describe('findAccountStateUpdated', () => {
  it('reads the last AccountStateUpdated event', () => {
    const events = [
      accountStateUpdated(1n, '0x' + '01'.repeat(32)),
      accountStateUpdated(2n, C1),
      extrinsicSuccess(),
    ];
    expect(findAccountStateUpdated(events, fakeApi())).toEqual({
      leafIndex: 2n,
      commitment: C1,
    });
  });

  it('throws without the event', () => {
    expect(() =>
      findAccountStateUpdated([extrinsicSuccess()], fakeApi()),
    ).toThrow('AccountStateUpdated');
  });
});

describe('stored state (real wasm state)', () => {
  let keys: AccountKeys;
  let state: AccountAssetState;
  const base = { version: 1 as const, accountPublicKey: '0x01', assetId: '1' };

  beforeAll(() => {
    keys = keysFromMnemonic(newMnemonic(), 0);
    const registration = keys.accountAssetRegistration(
      1,
      '0x' + '11'.repeat(32),
    );
    state = registration.accountAssetState();
    registration.free();
  });

  afterAll(() => {
    state.free();
    keys.clear();
  });

  it('has no leaf index until set, then round-trips through the record', () => {
    expect(state.leafIndex()).toBeUndefined();
    const unregistered = stateRecord(base, state, { pendingUnknown: true });
    expect(unregistered.leafIndex).toBeNull();
    expect(unregistered.pendingUnknown).toBe(true);
    expect(readStoredState(unregistered)).toMatchObject({
      status: 'pendingUnknown',
      balance: 0n,
      leafIndex: undefined,
    });

    state.setLeafIndex(5n);
    // Flags on the base record are not carried over.
    const flagged: AccountAssetStateRecord = {
      ...unregistered,
      stale: true,
    };
    const record = stateRecord(flagged, state);
    expect(record.leafIndex).toBe('5');
    expect('pendingUnknown' in record).toBe(false);
    expect('stale' in record).toBe(false);
    const info = readStoredState(record);
    expect(info).toMatchObject({
      status: 'ok',
      balance: 0n,
      leafIndex: 5n,
      nullifier: state.nullifier(),
      commitment: state.commitment(),
    });
    expect(info.pendingCommitment).toBeUndefined();
  });

  it('reports a stale record as stale', () => {
    const record: AccountAssetStateRecord = {
      ...stateRecord(base, state, { pendingUnknown: true }),
      stale: true,
    };
    expect(readStoredState(record).status).toBe('stale');
    expect(accountStateMessage('stale')).toBe(STALE_STATE_MESSAGE);
  });

  it('refuses a stale record before any proof', () => {
    expect(() =>
      assertSpendable({ stale: true }, { hasPendingState: () => false }),
    ).toThrow(StateStaleError);
  });

  it('flags the record when the outcome is unknown or the commit fails', () => {
    const unknown = settleRecord(
      { ...base, stateBytes: '', leafIndex: '5', updatedAt: 0 },
      state,
      { kind: 'unknown' },
    );
    expect(unknown.error).toBeUndefined();
    expect(unknown.record.pendingUnknown).toBe(true);

    // A registration state has no pending state: commit throws NoPendingState.
    const success: TxOutcome = {
      kind: 'success',
      leafIndex: 6n,
      commitment: C1,
    };
    const failed = settleRecord(unknown.record, state, success);
    expect(failed.error).toMatchObject({ code: 'NoPendingState' });
    expect(failed.record.pendingUnknown).toBe(true);
    expect(failed.record.leafIndex).toBe('5');

    const refused = settleRecord(failed.record, state, { kind: 'refused' });
    expect(refused.error).toBeUndefined();
    expect(refused.record.pendingUnknown).toBeUndefined();
  });

  it('reports pre-v1 bytes as unsupported, without a balance', () => {
    const record: AccountAssetStateRecord = {
      ...base,
      stateBytes: base64Encode(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])),
      leafIndex: '3',
      updatedAt: 0,
    };
    const info = readStoredState(record);
    expect(info.status).toBe('unsupported');
    expect(info.balance).toBeUndefined();
    expect(accountStateMessage(info.status)).toBe(UNSUPPORTED_STATE_MESSAGE);
  });

  it('reports a real v0.1 state as UnsupportedStateVersion, with the app message', () => {
    expect(() => restoreAccountAssetState(V01_STATE_BYTES)).toThrow(
      expect.objectContaining({ code: 'UnsupportedStateVersion' }),
    );
    let error: unknown;
    try {
      restoreAccountAssetState(V01_STATE_BYTES);
    } catch (err) {
      error = err;
    }
    expect(dartErrorMessage(error as never)).toMatch(
      /older, unsupported version/,
    );
    const info = readStoredState({
      ...base,
      stateBytes: V01_STATE_BYTES,
      leafIndex: null,
      updatedAt: 0,
    });
    expect(info.status).toBe('unsupported');
    expect(info.balance).toBeUndefined();
    expect(accountStateMessage(info.status)).toBe(UNSUPPORTED_STATE_MESSAGE);
  });

  it('reports corrupted v1 bytes as unreadable, and a missing record as missing', () => {
    const good = stateRecord(base, state);
    const bytes = Buffer.from(good.stateBytes, 'base64');
    const truncated = base64Encode(bytes.subarray(0, bytes.length - 10));
    expect(readStoredState({ ...good, stateBytes: truncated }).status).toBe(
      'unreadable',
    );
    expect(readStoredState(null)).toEqual({ status: 'missing' });
    expect(accountStateMessage('pendingUnknown')).toBe(OUTCOME_PENDING_MESSAGE);
    expect(accountStateMessage('ok')).toBeUndefined();
  });
});

describe('canRegisterAgain', () => {
  it('allows a retry only without a usable state', () => {
    expect(canRegisterAgain(null)).toBe(true);
    // An interrupted registration: flagged, no leaf index.
    expect(canRegisterAgain({ pendingUnknown: true, leafIndex: null })).toBe(
      true,
    );
    expect(canRegisterAgain({ leafIndex: '3' })).toBe(false);
    // A spend with an unknown outcome has a leaf index: never overwritten.
    expect(canRegisterAgain({ pendingUnknown: true, leafIndex: '3' })).toBe(
      false,
    );
  });
});
