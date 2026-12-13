import { TransactionError } from '@/services/transaction/outcome';
import type { TransactionResult } from '@/services/transaction/types';
import {
  accountStateUpdated,
  extrinsicFailed,
  extrinsicSuccess,
  fakeApi,
} from '@/test/fakeEvents';
import {
  C_PENDING,
  COMMITTED,
  CURRENT,
  fakePendingState,
  txResult,
  WITH_PENDING,
} from '@/test/fakeTx';
import type { AccountAssetStateRecord } from '@/types/asset';
import { base64Encode } from '@polkadot/util-crypto';
import { describe, expect, it, vi } from 'vitest';
import type { SubmitHooks } from '../helpers';
import { StatePersistError, submitWithPendingState } from '../helpers';

const C_OTHER = '0x' + 'ef'.repeat(32);

const TRANSITION = { kind: 'AssetMinting' as const, rootBlock: 42 };
const SHELF = [
  {
    stateBytes: base64Encode(new Uint8Array([9])),
    commitment: '0x' + 'aa'.repeat(32),
    kind: 'AssetMinting' as const,
    rootBlock: 40,
    shelvedAt: 1,
  },
];

const record: AccountAssetStateRecord = {
  version: 1,
  accountPublicKey: '0x01',
  assetId: '7',
  stateBytes: base64Encode(CURRENT),
  leafIndex: '4',
  updatedAt: 1,
};

function setup(
  submit: (hooks: SubmitHooks) => Promise<TransactionResult>,
  base: AccountAssetStateRecord = record,
) {
  const saved: AccountAssetStateRecord[] = [];
  const state = fakePendingState();
  const persistState = vi.fn((r: AccountAssetStateRecord) => {
    saved.push(r);
  });
  const submitSpy = vi.fn((hooks: SubmitHooks) => {
    // The pending state must already be in storage when the transaction goes out.
    expect(saved).toHaveLength(1);
    return submit(hooks);
  });
  const run = submitWithPendingState({
    record: base,
    state,
    persistState,
    submit: submitSpy,
    polkadotApi: fakeApi(),
    transition: TRANSITION,
  });
  return { saved, state, persistState, submitSpy, run };
}

describe('submitWithPendingState', () => {
  it('persists the pending state flagged before submitting, then the committed state', async () => {
    const { saved, submitSpy, run } = setup(async () =>
      txResult([accountStateUpdated(9n, C_PENDING), extrinsicSuccess()]),
    );
    const out = await run;
    expect(submitSpy).toHaveBeenCalledOnce();
    expect(saved).toHaveLength(2);
    expect(saved[0]).toMatchObject({
      stateBytes: base64Encode(WITH_PENDING),
      leafIndex: '4',
      pendingUnknown: true,
    });
    expect(saved[1].stateBytes).toBe(base64Encode(COMMITTED));
    expect(saved[1].leafIndex).toBe('9');
    expect(saved[1].pendingUnknown).toBeUndefined();
    expect(out).toMatchObject({ leafIndex: 9n, commitment: C_PENDING });
    expect(out.record).toBe(saved[1]);
  });

  it('leaves the pending-flagged record in storage while the submission is in flight', async () => {
    // A submission that never settles: the tab closes here.
    const { saved } = setup(() => new Promise<TransactionResult>(() => {}));
    await Promise.resolve();
    await Promise.resolve();
    expect(saved).toHaveLength(1);
    expect(saved[0].pendingUnknown).toBe(true);
    expect(saved[0].stateBytes).toBe(base64Encode(WITH_PENDING));
  });

  it('discards on a refusal, persists the discarded state and rethrows', async () => {
    const refusal = new TransactionError({
      stage: 'included',
      events: [extrinsicFailed()],
      error: 'refused',
    });
    const { saved, state, run } = setup(async () => {
      throw refusal;
    });
    await expect(run).rejects.toBe(refusal);
    expect(state.discardPendingState).toHaveBeenCalledOnce();
    expect(saved).toHaveLength(2);
    expect(saved[1].stateBytes).toBe(base64Encode(CURRENT));
    expect(saved[1].pendingUnknown).toBeUndefined();
  });

  it('keeps the pending state flagged when the outcome is unknown', async () => {
    const { saved, run } = setup(async () => {
      throw new TransactionError({ stage: 'lost', error: 'connection lost' });
    });
    await expect(run).rejects.toThrow('Transaction outcome unknown');
    expect(saved).toHaveLength(2);
    expect(saved[1]).toMatchObject({
      stateBytes: base64Encode(WITH_PENDING),
      pendingUnknown: true,
    });
  });

  it('keeps the record flagged and throws when the event is not this pending state', async () => {
    const { saved, run } = setup(async () =>
      txResult([accountStateUpdated(9n, C_OTHER), extrinsicSuccess()]),
    );
    await expect(run).rejects.toThrow('CommitmentMismatch');
    expect(saved[1]).toMatchObject({
      stateBytes: base64Encode(WITH_PENDING),
      pendingUnknown: true,
    });
  });

  it('marks the record awaiting a signature, then sent once the wallet signs', async () => {
    let onSignedSaves = -1;
    const { saved, run } = setup(() => Promise.reject(new Error('unused')));
    await run.catch(() => {});
    // The submitter above never signed: only the first save and the refusal's.
    expect(saved[0]).toMatchObject({
      pendingUnknown: true,
      awaitingSignature: true,
    });

    const signedSaved: AccountAssetStateRecord[] = [];
    await submitWithPendingState({
      record,
      state: fakePendingState(),
      persistState: (r) => signedSaved.push(r),
      submit: async ({ onSigned }) => {
        onSigned();
        onSignedSaves = signedSaved.length;
        throw new TransactionError({ stage: 'lost', error: 'connection lost' });
      },
      polkadotApi: fakeApi(),
      transition: TRANSITION,
    }).catch(() => {});
    expect(onSignedSaves).toBe(2);
    expect(signedSaved[1]).toMatchObject({
      stateBytes: base64Encode(WITH_PENDING),
      pendingUnknown: true,
    });
    expect(signedSaved[1].awaitingSignature).toBeUndefined();
    // Unknown outcome: flagged, and not awaiting a signature (it was sent).
    expect(signedSaved[2].pendingUnknown).toBe(true);
    expect(signedSaved[2].awaitingSignature).toBeUndefined();
  });

  it('discards and clears both flags when the wallet refuses to sign', async () => {
    const { saved, state, run } = setup(async () => {
      throw new TransactionError({
        stage: 'notSent',
        error: 'Cancelled',
        userRejected: true,
      });
    });
    await expect(run).rejects.toThrow('Cancelled');
    expect(state.discardPendingState).toHaveBeenCalledOnce();
    expect(saved[1].pendingUnknown).toBeUndefined();
    expect(saved[1].awaitingSignature).toBeUndefined();
  });

  it('says so clearly when the settled state cannot be saved, leaving the flagged record', async () => {
    const saved: AccountAssetStateRecord[] = [];
    let calls = 0;
    const run = submitWithPendingState({
      record,
      state: fakePendingState(),
      persistState: (r) => {
        calls++;
        if (calls === 2) throw new Error('quota exceeded');
        saved.push(r);
      },
      submit: async () =>
        txResult([accountStateUpdated(9n, C_PENDING), extrinsicSuccess()]),
      polkadotApi: fakeApi(),
      transition: TRANSITION,
    });
    const err = await run.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StatePersistError);
    expect((err as StatePersistError).outcomeKind).toBe('success');
    expect((err as Error).message).toContain('quota exceeded');
    expect(saved).toHaveLength(1);
    expect(saved[0].pendingUnknown).toBe(true);
  });

  it('sends nothing if the pending state cannot be persisted', async () => {
    const submit = vi.fn();
    await expect(
      submitWithPendingState({
        record,
        state: fakePendingState(),
        persistState: () => {
          throw new Error('quota exceeded');
        },
        submit,
        polkadotApi: fakeApi(),
        transition: TRANSITION,
      }),
    ).rejects.toThrow('quota exceeded');
    expect(submit).not.toHaveBeenCalled();
  });

  it('saves the transition before signing and the era end once signed', async () => {
    const { saved, run } = setup(async ({ onSigned }) => {
      onSigned({ mortalUntilBlock: 1064 });
      throw new TransactionError({ stage: 'lost', error: 'connection lost' });
    });
    await run.catch(() => {});
    expect(saved).toHaveLength(3);
    expect(saved[0].pendingTx).toEqual({ kind: 'AssetMinting', rootBlock: 42 });
    expect(saved[1].pendingTx).toEqual({
      kind: 'AssetMinting',
      rootBlock: 42,
      mortalUntilBlock: 1064,
    });
    // Unknown outcome: the signed pendingTx stays with the flagged record.
    expect(saved[2].pendingTx).toEqual(saved[1].pendingTx);
  });

  it('keeps the shelf through an unknown outcome and drops it on success', async () => {
    const shelvedRecord = { ...record, shelved: SHELF };
    const unknown = setup(async ({ onSigned }) => {
      onSigned();
      throw new TransactionError({ stage: 'lost', error: 'connection lost' });
    }, shelvedRecord);
    await unknown.run.catch(() => {});
    for (const r of unknown.saved) expect(r.shelved).toEqual(SHELF);

    const refused = setup(async () => {
      throw new TransactionError({
        stage: 'included',
        events: [extrinsicFailed()],
        error: 'refused',
      });
    }, shelvedRecord);
    await refused.run.catch(() => {});
    expect(refused.saved[1].shelved).toEqual(SHELF);
    expect(refused.saved[1].pendingTx).toBeUndefined();

    const success = setup(
      async () =>
        txResult([accountStateUpdated(9n, C_PENDING), extrinsicSuccess()]),
      shelvedRecord,
    );
    await success.run;
    expect(success.saved[1].shelved).toBeUndefined();
    expect(success.saved[1].pendingTx).toBeUndefined();
  });
});
