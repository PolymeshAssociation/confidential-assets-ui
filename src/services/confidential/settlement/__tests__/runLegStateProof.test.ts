import { TransactionError } from '@/services/transaction/outcome';
import type { TransactionResult } from '@/services/transaction/types';
import {
  accountStateUpdated,
  extrinsicFailed,
  extrinsicSuccess,
  fakeApi,
  stateUpdated,
  transactionFeePaid,
} from '@/test/fakeEvents';
import { C_PENDING, CURRENT, fakePendingState, txResult } from '@/test/fakeTx';
import { newKeys } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import { base64Encode } from '@polkadot/util-crypto';
import type { AccountKeys } from '@polymesh/dart-wasm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { DartApi, LegStateProofKind } from '../../dartApi';
import { isStateLocked } from '../../stateLock';
import type { LegStateProofParams } from '../settlementHelpers';
import { LegProofRefusedError, runLegStateProof } from '../settlementHelpers';

// The chain reads of the state check and of the leaf path are not what these tests are about.
vi.mock('../../stateHealth', () => ({ assertStateCurrent: vi.fn() }));
vi.mock('@/utils/curveTreeQueries', () => ({
  readAccountLeafPathInputs: vi.fn(async () => ({})),
}));

// The worker's state after a proof: a fake that holds a pending update (a real one needs a
// real proof, which needs a chain).
vi.mock('../../stateAfterProof', () => ({
  stateAfterProof: (sent: { free(): void }) => {
    sent.free();
    return fakePendingState();
  },
}));

const DID = '0x' + '42'.repeat(32);
const SETTLEMENT = '0x' + '77'.repeat(32);
const PROOF_HEX = '0x' + 'ab'.repeat(10);

/** The fake api of `fakeEvents`, with the leg query and a recording `tx` factory. */
function api(calls: string[]): ApiPromise {
  const base = fakeApi() as unknown as Record<string, unknown>;
  const txFactory = new Proxy(
    {},
    {
      get: (_t, name: string) => (proof: string) => {
        calls.push(name);
        return { method: name, proof };
      },
    },
  );
  return {
    ...base,
    query: {
      confidentialAssets: {
        settlementLegs: async () => ({
          isNone: false,
          unwrap: () => ({ toU8a: () => new Uint8Array([9, 9]) }),
        }),
      },
    },
    tx: { confidentialAssets: txFactory },
  } as unknown as ApiPromise;
}

describe('runLegStateProof', () => {
  let keys: AccountKeys;
  let record: AccountAssetStateRecord;
  let nullifier: string;

  beforeAll(() => {
    keys = newKeys();
    const registration = keys.accountAssetRegistration(7, DID);
    const state = registration.accountAssetState();
    registration.free();
    state.setLeafIndex(4n);
    nullifier = state.nullifier();
    record = {
      version: 1,
      accountPublicKey: '0x01',
      assetId: '7',
      stateBytes: base64Encode(state.toBytes()),
      leafIndex: '4',
      updatedAt: 1,
    };
    state.free();
  });

  afterAll(() => keys.clear());

  let saved: AccountAssetStateRecord[];
  let calls: string[];
  let dart: DartApi;
  let legStateProof: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    saved = [];
    calls = [];
    legStateProof = vi.fn(async () => ({
      proofHex: PROOF_HEX,
      transition: { kind: 'SenderAffirmation', rootBlock: 5 },
      publicValues: { nullifier, updatedCommitment: C_PENDING },
      stateBytes: new Uint8Array([0]),
    }));
    dart = {
      accountLeafPath: vi.fn(async () => ({ pathBytes: new Uint8Array([1]) })),
      legStateProof,
    } as unknown as DartApi;
  });

  const params = (
    submit: () => Promise<TransactionResult>,
  ): LegStateProofParams & { submitTransaction: ReturnType<typeof vi.fn> } => ({
    settlementId: SETTLEMENT,
    legId: 0,
    assetId: '7',
    record,
    polkadotApi: api(calls),
    dart,
    submitTransaction: vi.fn(submit),
    persistState: (r) => saved.push(r),
  });

  const success = async () =>
    txResult(
      [accountStateUpdated(9n, C_PENDING), extrinsicSuccess()],
      '5Signer',
    );
  const refusal = (name: string) => async () => {
    throw new TransactionError(
      { stage: 'included', events: [extrinsicFailed(name)] },
      `Refused (confidentialAssets.${name})`,
    );
  };

  it('runs beforeProof under the lock and builds nothing when it throws', async () => {
    const p = params(success);
    let lockedDuringHook = false;
    const stop = new Error('not now');
    await expect(
      runLegStateProof('instantReceiverAffirmation', p, {
        beforeProof: async () => {
          lockedDuringHook = isStateLocked(record.accountPublicKey, '7');
          throw stop;
        },
      }),
    ).rejects.toBe(stop);
    expect(lockedDuringHook).toBe(true);
    expect(legStateProof).not.toHaveBeenCalled();
    expect(p.submitTransaction).not.toHaveBeenCalled();
    expect(saved).toHaveLength(0);
    expect(isStateLocked(record.accountPublicKey, '7')).toBe(false);
  });

  it('wraps an included refusal in LegProofRefusedError, keeping the message and the cause', async () => {
    const run = runLegStateProof(
      'instantReceiverAffirmation',
      params(refusal('NotLastPendingAffirmation')),
    );
    const err = await run.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LegProofRefusedError);
    const refused = err as LegProofRefusedError;
    expect(refused.kind).toBe('instantReceiverAffirmation');
    expect(refused.dispatchError).toBe('NotLastPendingAffirmation');
    expect(refused.section).toBe('confidentialAssets');
    expect(refused.message).toMatch(/NotLastPendingAffirmation/);
    expect(refused.cause).toBeInstanceOf(TransactionError);
  });

  it('leaves the record spendable after a refusal', async () => {
    await runLegStateProof(
      'receiverRevertAffirmation',
      params(refusal('InvalidAffirmationStatusTransition')),
    ).catch(() => {});
    const last = saved.at(-1)!;
    expect(last.pendingUnknown).toBeUndefined();
    expect(last.stale).toBeUndefined();
    expect(last.stateBytes).toBe(base64Encode(CURRENT));
  });

  it('flags the record stale on NullifierAlreadyUsed', async () => {
    const err = await runLegStateProof(
      'receiverAffirmation',
      params(refusal('NullifierAlreadyUsed')),
    ).catch((e: unknown) => e);
    expect(err).toMatchObject({ dispatchError: 'NullifierAlreadyUsed' });
    const last = saved.at(-1)!;
    expect(last.stale).toBe(true);
    expect(last.pendingUnknown).toBeUndefined();
    expect(last.stateBytes).toBe(base64Encode(CURRENT));
  });

  it('does not wrap or flag a wallet cancellation', async () => {
    const cancel = new TransactionError({
      stage: 'notSent',
      error: 'Cancelled',
      userRejected: true,
    });
    const err = await runLegStateProof(
      'instantSenderAffirmation',
      params(async () => {
        throw cancel;
      }),
    ).catch((e: unknown) => e);
    expect(err).toBe(cancel);
    expect(saved.at(-1)!.stale).toBeUndefined();
    expect(saved.at(-1)!.pendingUnknown).toBeUndefined();
  });

  it('does not wrap an unknown outcome', async () => {
    const err = await runLegStateProof(
      'instantSenderAffirmation',
      params(async () => {
        throw new TransactionError({ stage: 'lost', error: 'connection lost' });
      }),
    ).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(LegProofRefusedError);
    expect((err as Error).name).toBe('TransactionOutcomeUnknownError');
    expect(saved.at(-1)!.pendingUnknown).toBe(true);
    expect(saved.at(-1)!.stale).toBeUndefined();
  });

  it("returns the public record, the proof's values matched to the event", async () => {
    const out = await runLegStateProof(
      'senderAffirmation',
      params(async () =>
        txResult(
          [
            stateUpdated({
              kind: 'SenderAffirmation',
              leafIndex: 9n,
              commitment: C_PENDING,
              nullifier,
              legRef: { settlementId: SETTLEMENT, legId: 0 },
            }),
            transactionFeePaid('5Signer', 1_000_000n),
            extrinsicSuccess(),
          ],
          '5Signer',
        ),
      ),
    );
    expect(out.chainRecord).toEqual({
      envelope: {
        call: 'senderAffirmation',
        source: 'transaction',
        txHash: '0xaa',
        blockHash: '0xbb',
        blockNumber: 10,
        txIndex: 1,
        final: true,
        signer: '5Signer',
        fee: { payer: '5Signer', amount: '1000000', tip: '0' },
        protocolFee: null,
      },
      proof: { bytes: 10, count: 1 },
      updates: [
        {
          kind: 'SenderAffirmation',
          nullifier,
          proofCommitment: C_PENDING,
          rootBlock: 5,
          legRef: { settlementId: SETTLEMENT, legId: 0 },
          event: {
            leafIndex: '9',
            commitment: C_PENDING,
            nullifier,
            kind: 'SenderAffirmation',
          },
          matches: true,
        },
      ],
      details: null,
    });
    expect(() => JSON.stringify(out.chainRecord)).not.toThrow();
  });

  it('leaves the record unmatched when the event cannot be decoded', async () => {
    const out = await runLegStateProof('senderAffirmation', params(success));
    expect(out.chainRecord.updates[0].event).toBeNull();
    expect(out.chainRecord.updates[0].matches).toBeNull();
    expect(out.chainRecord.envelope.fee).toBeNull();
  });

  it('submits each new kind as its own extrinsic', async () => {
    const kinds: LegStateProofKind[] = [
      'instantSenderAffirmation',
      'instantReceiverAffirmation',
      'receiverRevertAffirmation',
    ];
    for (const kind of kinds) {
      calls.length = 0;
      const p = params(success);
      await runLegStateProof(kind, p);
      expect(calls).toEqual([kind]);
      expect(p.submitTransaction).toHaveBeenCalledWith(
        expect.objectContaining({ tag: `confidentialAssets.${kind}` }),
      );
      expect(legStateProof).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind }),
      );
    }
  });
});
