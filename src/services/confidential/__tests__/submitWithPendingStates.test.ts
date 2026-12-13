import { TransactionError } from '@/services/transaction/outcome';
import type { TransactionResult } from '@/services/transaction/types';
import {
  accountStateUpdated,
  extrinsicFailed,
  extrinsicSuccess,
  fakeApi,
} from '@/test/fakeEvents';
import { txResult } from '@/test/fakeTx';
import type { AccountAssetStateRecord } from '@/types/asset';
import { base64Encode } from '@polkadot/util-crypto';
import type { AccountAssetState } from '@polymesh/dart-wasm';
import { describe, expect, it, vi } from 'vitest';
import type { PendingParty, SubmitHooks } from '../helpers';
import { StatePersistError, submitWithPendingStates } from '../helpers';

const TRANSITION = {
  kind: 'InstantSenderAffirmation' as const,
  rootBlock: 42,
};

/** The pending commitment of party `n`. */
const PC = (n: number) => '0x' + n.toString(16).padStart(2, '0').repeat(32);

/** A party's fake state: its bytes say which phase it is in; `n` tells parties apart. */
function fakeParty(n: number) {
  const current = new Uint8Array([n, 1]);
  const withPending = new Uint8Array([n, 2]);
  const committed = new Uint8Array([n, 3]);
  const pendingCommitment = PC(n);
  let bytes = withPending;
  let leafIndex: bigint | undefined = BigInt(n);
  const state = {
    toBytes: () => bytes,
    leafIndex: () => leafIndex,
    pendingCommitment: () =>
      bytes === withPending ? pendingCommitment : undefined,
    commitPendingState: vi.fn((index: bigint, commitment: string) => {
      if (commitment !== pendingCommitment) {
        throw new Error('CommitmentMismatch');
      }
      bytes = committed;
      leafIndex = index;
    }),
    discardPendingState: vi.fn(() => {
      bytes = current;
      return true;
    }),
  };
  const record: AccountAssetStateRecord = {
    version: 1,
    accountPublicKey: `0x0${n}`,
    assetId: '7',
    stateBytes: base64Encode(current),
    leafIndex: String(n),
    updatedAt: 1,
  };
  return {
    state: state as typeof state & AccountAssetState,
    record,
    bytes: { current, withPending, committed },
    pendingCommitment,
  };
}

type Fake = ReturnType<typeof fakeParty>;

/** Finds this party's event by its commitment's leaf index marker (n * 100). */
function party(
  fake: Fake,
  n: number,
  find?: PendingParty['findUpdate'],
): PendingParty {
  return {
    record: fake.record,
    state: fake.state,
    transition: TRANSITION,
    findUpdate:
      find ??
      ((events) => {
        for (const { event } of events) {
          const data = (
            event as unknown as {
              data: {
                leafIndex: { toBigInt(): bigint };
                accountCommitment: { toHex(): string };
              };
            }
          ).data;
          const leafIndex = data.leafIndex?.toBigInt();
          if (leafIndex !== undefined && leafIndex / 100n === BigInt(n)) {
            return { leafIndex, commitment: data.accountCommitment.toHex() };
          }
        }
        return undefined;
      }),
  };
}

function setup(
  submit: (
    hooks: SubmitHooks,
    saved: AccountAssetStateRecord[],
  ) => Promise<TransactionResult>,
  options: {
    fail?: (r: AccountAssetStateRecord, call: number) => boolean;
  } = {},
) {
  const a = fakeParty(1);
  const b = fakeParty(2);
  const saved: AccountAssetStateRecord[] = [];
  const order: string[] = [];
  let calls = 0;
  const persistState = vi.fn((r: AccountAssetStateRecord) => {
    calls += 1;
    if (options.fail?.(r, calls)) throw new Error('QuotaExceeded');
    saved.push(r);
    order.push(`persist:${r.accountPublicKey}`);
  });
  const submitSpy = vi.fn((hooks: SubmitHooks) => {
    order.push('submit');
    return submit(hooks, saved);
  });
  const run = submitWithPendingStates({
    parties: [party(a, 1), party(b, 2)],
    persistState,
    submit: submitSpy,
    polkadotApi: fakeApi(),
  });
  return { a, b, saved, order, persistState, submitSpy, run };
}

/** The last record saved for a party. */
const lastOf = (saved: AccountAssetStateRecord[], fake: Fake) =>
  [...saved]
    .reverse()
    .find((r) => r.accountPublicKey === fake.record.accountPublicKey)!;

describe('submitWithPendingStates', () => {
  it('persists every party flagged and awaiting signature before submitting', async () => {
    const { a, b, saved, order, run } = setup(
      () => new Promise<TransactionResult>(() => {}),
    );
    await Promise.resolve();
    expect(order).toEqual(['persist:0x01', 'persist:0x02', 'submit']);
    for (const [i, fake] of [a, b].entries()) {
      expect(saved[i]).toMatchObject({
        accountPublicKey: fake.record.accountPublicKey,
        stateBytes: base64Encode(fake.bytes.withPending),
        pendingUnknown: true,
        awaitingSignature: true,
        pendingTx: TRANSITION,
      });
    }
    void run;
  });

  it('writes every party as sent in onSigned, before the extrinsic is sent, with the era end', async () => {
    let afterSigned: AccountAssetStateRecord[] = [];
    const { run } = setup(
      ({ onSigned }, saved) =>
        new Promise<TransactionResult>(() => {
          onSigned({ mortalUntilBlock: 99 });
          afterSigned = saved.slice(2);
        }),
    );
    await Promise.resolve();
    void run;
    expect(afterSigned).toHaveLength(2);
    for (const r of afterSigned) {
      expect(r.pendingUnknown).toBe(true);
      expect(r.awaitingSignature).toBeUndefined();
      expect(r.pendingTx).toEqual({ ...TRANSITION, mortalUntilBlock: 99 });
    }
  });

  it('a failed write before signing restores the records already written and sends nothing', async () => {
    const { a, saved, submitSpy, run } = setup(async () => txResult([]), {
      fail: (_r, call) => call === 2,
    });
    await expect(run).rejects.toThrow('QuotaExceeded');
    expect(submitSpy).not.toHaveBeenCalled();
    expect(saved).toHaveLength(2);
    expect(saved[1]).toBe(a.record);
  });

  it('a failed write in onSigned sends nothing and discards every pending update', async () => {
    let sent = false;
    const { a, b, saved, run } = setup(
      async ({ onSigned }) => {
        // As signAndWatch: an onSigned that throws makes the signer throw before sending.
        onSigned({});
        sent = true;
        return txResult([]);
      },
      { fail: (_r, call) => call === 4 },
    );
    await expect(run).rejects.toThrow('QuotaExceeded');
    expect(sent).toBe(false);
    for (const fake of [a, b]) {
      expect(fake.state.discardPendingState).toHaveBeenCalledOnce();
      const last = lastOf(saved, fake);
      expect(last.stateBytes).toBe(base64Encode(fake.bytes.current));
      expect(last.pendingUnknown).toBeUndefined();
    }
  });

  it('success commits each party from its own event', async () => {
    const { a, b, saved, run } = setup(async () =>
      txResult([
        accountStateUpdated(201n, PC(2)),
        accountStateUpdated(101n, PC(1)),
        extrinsicSuccess(),
      ]),
    );
    const out = await run;
    expect(out.parties.map((p) => p.outcome.kind)).toEqual([
      'success',
      'success',
    ]);
    expect(lastOf(saved, a)).toMatchObject({
      leafIndex: '101',
      stateBytes: base64Encode(a.bytes.committed),
    });
    expect(lastOf(saved, b)).toMatchObject({
      leafIndex: '201',
      stateBytes: base64Encode(b.bytes.committed),
    });
    for (const fake of [a, b]) {
      const last = lastOf(saved, fake);
      expect(last.pendingUnknown).toBeUndefined();
      expect(last.pendingTx).toBeUndefined();
    }
    expect(out.parties[0].record).toBe(lastOf(saved, a));
  });

  it('a party without its event stays flagged while the other commits', async () => {
    const { a, b, saved, run } = setup(async () =>
      txResult([accountStateUpdated(101n, PC(1)), extrinsicSuccess()]),
    );
    const out = await run;
    expect(out.parties[0].outcome.kind).toBe('success');
    expect(out.parties[1].outcome.kind).toBe('unknown');
    expect(lastOf(saved, a).pendingUnknown).toBeUndefined();
    expect(lastOf(saved, b)).toMatchObject({
      pendingUnknown: true,
      pendingTx: TRANSITION,
      stateBytes: base64Encode(b.bytes.withPending),
    });
  });

  it("a commitment that isn't the party's leaves it flagged, with the error", async () => {
    const { a, b, saved, run } = setup(async () =>
      txResult([
        accountStateUpdated(101n, PC(1)),
        accountStateUpdated(201n, '0x' + 'ee'.repeat(32)),
        extrinsicSuccess(),
      ]),
    );
    const out = await run;
    expect(out.parties[1].error).toBeInstanceOf(Error);
    expect(lastOf(saved, b).pendingUnknown).toBe(true);
    expect(lastOf(saved, a).pendingUnknown).toBeUndefined();
  });

  it('a refusal discards every pending update; seen before finality it shelves each', async () => {
    const refusal = new TransactionError({
      stage: 'included',
      events: [extrinsicFailed('InvalidProof')],
      error: 'refused',
      finalized: false,
    });
    const { a, b, saved, run } = setup(async ({ onSigned }) => {
      onSigned({});
      throw refusal;
    });
    await expect(run).rejects.toBe(refusal);
    for (const fake of [a, b]) {
      const last = lastOf(saved, fake);
      expect(last.stateBytes).toBe(base64Encode(fake.bytes.current));
      expect(last.pendingUnknown).toBeUndefined();
      expect(last.shelved).toHaveLength(1);
      expect(last.shelved![0].commitment).toBe(fake.pendingCommitment);
    }
  });

  it('an unknown outcome keeps every record flagged with its pendingTx', async () => {
    const { a, b, saved, run } = setup(async ({ onSigned }) => {
      onSigned({ mortalUntilBlock: 50 });
      throw new TransactionError({ stage: 'lost', error: 'disconnected' });
    });
    await expect(run).rejects.toThrow(/outcome unknown/i);
    for (const fake of [a, b]) {
      expect(lastOf(saved, fake)).toMatchObject({
        pendingUnknown: true,
        stateBytes: base64Encode(fake.bytes.withPending),
        pendingTx: { ...TRANSITION, mortalUntilBlock: 50 },
      });
    }
  });

  it('throws StatePersistError after trying every party when a settled record cannot be saved', async () => {
    const { b, saved, run } = setup(
      async () =>
        txResult([
          accountStateUpdated(101n, '0x' + '01'.repeat(32)),
          accountStateUpdated(201n, '0x' + '02'.repeat(32)),
          extrinsicSuccess(),
        ]),
      { fail: (r, call) => call === 3 && r.accountPublicKey === '0x01' },
    );
    await expect(run).rejects.toBeInstanceOf(StatePersistError);
    expect(lastOf(saved, b)).toMatchObject({ leafIndex: '201' });
  });
});
