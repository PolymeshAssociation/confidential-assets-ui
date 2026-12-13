import { keysFromMnemonic, newMnemonic } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import { base64Encode } from '@polkadot/util-crypto';
import type { AccountAssetState, AccountKeys } from '@polymesh/dart-wasm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  assertSpendable,
  settleRecord,
  shelvePendingUpdate,
  stateRecord,
} from '../../helpers';
import { StateInUseError, withStateLock } from '../../stateLock';
import {
  NotHandedOverError,
  withdrawHandedOverProof,
} from '../withdrawHandedOverProof';

const ACCOUNT = '0x' + 'aa'.repeat(32);
const ASSET = '3';
const PENDING_COMMITMENT = '0x' + '5c'.repeat(32);
const HANDED_OVER = {
  kind: 'InstantReceiverAffirmation' as const,
  rootBlock: 77,
  handedOver: {
    settlementRef: '0x' + '01'.repeat(32),
    submitter: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
  },
};

/** A state holding a pending update: its bytes say which. */
function fakeState() {
  const committed = new Uint8Array([1]);
  const withPending = new Uint8Array([2]);
  let bytes = withPending;
  const state = {
    toBytes: () => bytes,
    leafIndex: () => 4n,
    hasPendingState: () => bytes === withPending,
    pendingCommitment: () =>
      bytes === withPending ? PENDING_COMMITMENT : undefined,
    discardPendingState: vi.fn(() => {
      bytes = committed;
      return true;
    }),
    free: vi.fn(),
  };
  return {
    state: state as typeof state & AccountAssetState,
    committed: base64Encode(committed),
    withPending: base64Encode(withPending),
  };
}

function store(record: AccountAssetStateRecord | null) {
  const saved: AccountAssetStateRecord[] = [];
  return {
    saved,
    readState: () => saved[saved.length - 1] ?? record,
    persistState: (r: AccountAssetStateRecord) => saved.push(r),
  };
}

describe('withdrawHandedOverProof', () => {
  let keys: AccountKeys;
  let real: AccountAssetState;
  beforeAll(() => {
    keys = keysFromMnemonic(newMnemonic(), 0);
    const registration = keys.accountAssetRegistration(
      3,
      '0x' + '11'.repeat(32),
    );
    real = registration.accountAssetState();
    registration.free();
    real.setLeafIndex(4n);
  });
  afterAll(() => {
    real.free();
    keys.clear();
  });

  const base = {
    version: 1 as const,
    accountPublicKey: ACCOUNT,
    assetId: ASSET,
  };

  it('refuses a record that is not handed over', async () => {
    // A real state flagged for an ordinary transaction, and one with no record at all.
    const flagged = stateRecord(base, real, {
      pendingUnknown: true,
      pendingTx: { kind: 'SenderAffirmation', rootBlock: 5 },
    });
    const s = store(flagged);
    await expect(
      withdrawHandedOverProof({
        accountPublicKey: ACCOUNT,
        assetId: ASSET,
        ...s,
      }),
    ).rejects.toBeInstanceOf(NotHandedOverError);
    await expect(
      withdrawHandedOverProof({
        accountPublicKey: ACCOUNT,
        assetId: ASSET,
        ...store(null),
      }),
    ).rejects.toBeInstanceOf(NotHandedOverError);
    expect(s.saved).toEqual([]);
  });

  it('refuses a handed-over record whose state holds no pending update', async () => {
    const record = stateRecord(base, real, {
      pendingUnknown: true,
      pendingTx: HANDED_OVER,
    });
    const s = store(record);
    await expect(
      withdrawHandedOverProof({
        accountPublicKey: ACCOUNT,
        assetId: ASSET,
        ...s,
      }),
    ).rejects.toBeInstanceOf(NotHandedOverError);
    expect(s.saved).toEqual([]);
  });

  it('shelves the update, unflags the record, and the result is spendable', async () => {
    const fake = fakeState();
    const record: AccountAssetStateRecord = {
      ...base,
      stateBytes: fake.withPending,
      leafIndex: '4',
      pendingUnknown: true,
      pendingTx: HANDED_OVER,
      updatedAt: 1,
    };
    const s = store(record);
    const next = await withdrawHandedOverProof({
      accountPublicKey: ACCOUNT,
      assetId: ASSET,
      ...s,
      restoreState: () => fake.state,
    });
    expect(s.saved).toEqual([next]);
    expect(next.stateBytes).toBe(fake.committed);
    expect(next.pendingUnknown).toBeUndefined();
    expect(next.pendingTx).toBeUndefined();
    expect(next.shelved).toEqual([
      expect.objectContaining({
        stateBytes: fake.withPending,
        commitment: PENDING_COMMITMENT,
        kind: 'InstantReceiverAffirmation',
        rootBlock: 77,
      }),
    ]);
    expect(fake.state.free).toHaveBeenCalled();
    expect(() => assertSpendable(next, fake.state)).not.toThrow();
  });

  it('gives the shelf settleRecord gives for a refusal seen before finality', () => {
    const a = fakeState();
    const b = fakeState();
    const record: AccountAssetStateRecord = {
      ...base,
      stateBytes: a.withPending,
      leafIndex: '4',
      pendingUnknown: true,
      pendingTx: HANDED_OVER,
      updatedAt: 1,
    };
    vi.useFakeTimers({ now: 1_000 });
    try {
      const shelf = shelvePendingUpdate(record, a.state, HANDED_OVER);
      const settled = settleRecord(record, b.state, {
        kind: 'refused',
        beforeFinality: true,
      });
      expect(settled.record.shelved).toEqual(shelf);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a held state lock gives StateInUseError', async () => {
    const fake = fakeState();
    const s = store({
      ...base,
      stateBytes: fake.withPending,
      leafIndex: '4',
      pendingUnknown: true,
      pendingTx: HANDED_OVER,
      updatedAt: 1,
    });
    let release!: () => void;
    const held = withStateLock(
      ACCOUNT,
      ASSET,
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    await expect(
      withdrawHandedOverProof({
        accountPublicKey: ACCOUNT,
        assetId: ASSET,
        ...s,
        restoreState: () => fake.state,
      }),
    ).rejects.toBeInstanceOf(StateInUseError);
    release();
    await held;
    expect(s.saved).toEqual([]);
  });
});
