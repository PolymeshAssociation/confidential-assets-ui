import { TransactionError } from '@/services/transaction/outcome';
import type { TransactionResult } from '@/services/transaction/types';
import {
  extrinsicFailed,
  extrinsicSuccess,
  fakeApi,
  instantAffirmationUpdated,
} from '@/test/fakeEvents';
import {
  fakeIndexedPendingState,
  pendingCommitmentOf,
  txResult,
} from '@/test/fakeTx';
import { newKeys, publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import { PasswordEntryCancelledError } from '@/utils/error';
import type { ApiPromise } from '@polkadot/api';
import { base64Encode } from '@polkadot/util-crypto';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { DartApi, DartKeylessApi } from '../../dartApi';
import { StateNotSpendableError } from '../../stateErrors';
import { isStateLocked } from '../../stateLock';
import { SettlementOutcomeUnknownError } from '../createSettlement';
import type {
  ExecuteInstantSettlementParams,
  InstantSettlementLeg,
} from '../executeInstantSettlement';
import {
  InstantSettlementRefusedError,
  InstantSettlementUnavailableError,
  executeInstantSettlement,
} from '../executeInstantSettlement';

// The chain reads (state check, paths, the settlement proof's asset tree) are not what these
// tests are about: the chain tests cover them.
vi.mock('../../stateHealth', () => ({ assertStateCurrent: vi.fn() }));
vi.mock('@/utils/curveTreeQueries', () => ({
  readAccountLeafPathInputs: vi.fn(async () => ({})),
}));
const REF = '0x' + '77'.repeat(32);
const buildSettlementProof = vi.fn<(args: unknown) => Promise<unknown>>(
  async () => ({
    proofHex: '0xaa',
    settlementRef: REF,
    legCount: 1,
    rootBlock: 5,
    legs: [new Uint8Array([7, 7])],
  }),
);
vi.mock('../buildSettlementProof', () => ({
  buildSettlementProof: (args: unknown) => buildSettlementProof(args),
}));
const queryNullifiersSpent = vi.fn();
vi.mock('../../nullifierSpent', () => ({
  queryNullifiersSpent: (args: unknown) => queryNullifiersSpent(args),
}));

vi.mock('../../stateAfterProof', () => ({
  stateAfterProof: (sent: { free(): void }, bytes: Uint8Array) => {
    sent.free();
    return fakeIndexedPendingState(bytes[0]);
  },
}));

const DID = '0x' + '42'.repeat(32);
const SIGNER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

function api(calls: string[]): ApiPromise {
  const base = fakeApi() as unknown as {
    events: { confidentialAssets: Record<string, unknown> };
  };
  return {
    ...base,
    events: {
      ...base.events,
      confidentialAssets: {
        ...base.events.confidentialAssets,
        SettlementCreated: { is: () => false },
      },
    },
    tx: {
      confidentialAssets: {
        executeInstantSettlement: (proof: string) => {
          calls.push('executeInstantSettlement');
          return { method: 'executeInstantSettlement', proof };
        },
      },
    },
    rpc: {
      chain: {
        getHeader: async () => ({ hash: { toHex: () => '0xbe57' } }),
      },
    },
  } as unknown as ApiPromise;
}

describe('executeInstantSettlement', () => {
  const parties = {} as Record<
    'sender' | 'receiver' | 'mediator',
    { key: string; record: AccountAssetStateRecord; nullifier: string }
  >;

  beforeAll(() => {
    for (const role of ['sender', 'receiver', 'mediator'] as const) {
      const keys = newKeys();
      const key = publicKeysOf(keys).accountPublicKey;
      const registration = keys.accountAssetRegistration(7, DID);
      const state = registration.accountAssetState();
      registration.free();
      state.setLeafIndex(4n);
      parties[role] = {
        key,
        nullifier: state.nullifier(),
        record: {
          version: 1,
          accountPublicKey: key,
          assetId: '7',
          stateBytes: base64Encode(state.toBytes()),
          leafIndex: '4',
          updatedAt: 1,
        },
      };
      state.free();
      keys.clear();
    }
  });

  afterAll(() => vi.restoreAllMocks());

  let saved: AccountAssetStateRecord[];
  let calls: string[];
  let store: Map<string, AccountAssetStateRecord>;
  let keyed: Record<string, DartApi>;
  let withKeys: ReturnType<typeof vi.fn>;
  let keyless: DartKeylessApi & {
    instantSettlementProof: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    saved = [];
    calls = [];
    buildSettlementProof.mockClear();
    queryNullifiersSpent.mockReset();
    store = new Map(
      (['sender', 'receiver'] as const).map((r) => [
        parties[r].key,
        parties[r].record,
      ]),
    );
    keyed = {};
    (['sender', 'receiver', 'mediator'] as const).forEach((role, i) => {
      keyed[parties[role].key] = {
        accountLeafPath: vi.fn(async () => ({
          pathBytes: new Uint8Array([1]),
        })),
        legStateProof: vi.fn(async (args: { kind: string }) => ({
          proofHex: `0x0${i + 1}`,
          transition: {
            kind:
              args.kind === 'instantSenderAffirmation'
                ? 'InstantSenderAffirmation'
                : 'InstantReceiverAffirmation',
            rootBlock: 5,
          },
          publicValues: {
            nullifier: parties[role].nullifier,
            updatedCommitment: pendingCommitmentOf(i + 1),
          },
          stateBytes: new Uint8Array([i + 1]),
        })),
        mediatorAffirmationProof: vi.fn(async () => ({ proofHex: '0x0m' })),
      } as unknown as DartApi;
    });
    withKeys = vi.fn(
      async (account: string, op: (dart: DartApi) => Promise<unknown>) =>
        op(keyed[account]),
    );
    keyless = {
      instantSettlementProof: vi.fn(async () => ({
        proofHex: '0x' + 'ff'.repeat(100),
        settlementRef: REF,
        legCount: 1,
      })),
    } as unknown as typeof keyless;
  });

  const leg = (): InstantSettlementLeg =>
    ({
      amount: 0n,
      senderPublicKeys: {
        toJs: () => ({ accountPublicKey: parties.sender.key }),
      },
      receiverPublicKeys: {
        toJs: () => ({ accountPublicKey: parties.receiver.key }),
      },
      assetState: { assetId: () => 7 },
      mediatorAccountKeys: [parties.mediator.key],
    }) as unknown as InstantSettlementLeg;

  const params = (
    submit: () => Promise<TransactionResult>,
    over: Partial<ExecuteInstantSettlementParams> = {},
  ) => {
    const submitTransaction = vi.fn(
      async (args: { onSigned?: (info?: object) => void }) => {
        args.onSigned?.({});
        return submit();
      },
    );
    return {
      legs: [leg()],
      submitter: SIGNER,
      polkadotApi: api(calls),
      dart: keyless,
      withKeys:
        withKeys as unknown as ExecuteInstantSettlementParams['withKeys'],
      submitTransaction,
      readState: (account: string) => store.get(account) ?? null,
      persistState: (r: AccountAssetStateRecord) => {
        saved.push(r);
        store.set(r.accountPublicKey, r);
      },
      ...over,
    } satisfies ExecuteInstantSettlementParams;
  };

  const update = (role: 'sender' | 'receiver', n: number, leaf: bigint) =>
    instantAffirmationUpdated({
      role,
      settlementRef: REF,
      legId: 0,
      leafIndex: leaf,
      commitment: pendingCommitmentOf(n),
      nullifier: parties[role].nullifier,
    });
  const success = async () =>
    txResult([
      update('receiver', 2, 21n),
      update('sender', 1, 20n),
      extrinsicSuccess(),
    ]);
  const refusal = (name: string) => async () => {
    throw new TransactionError(
      { stage: 'included', events: [extrinsicFailed(name)] },
      `Refused (confidentialAssets.${name})`,
    );
  };

  it('builds nothing when a state is not spendable', async () => {
    store.set(parties.receiver.key, {
      ...parties.receiver.record,
      pendingUnknown: true,
    });
    const p = params(success);
    await expect(executeInstantSettlement(p)).rejects.toBeInstanceOf(
      StateNotSpendableError,
    );
    expect(buildSettlementProof).not.toHaveBeenCalled();
    expect(withKeys).not.toHaveBeenCalled();
    expect(p.submitTransaction).not.toHaveBeenCalled();
    expect(saved).toHaveLength(0);
    expect(isStateLocked(parties.sender.key, '7')).toBe(false);
    expect(isStateLocked(parties.receiver.key, '7')).toBe(false);
  });

  it('refuses a transfer that spends one state twice before anything else', async () => {
    const self = {
      ...leg(),
      receiverPublicKeys: leg().senderPublicKeys,
    } as InstantSettlementLeg;
    const p = params(success, { legs: [self] });
    const err = await executeInstantSettlement(p).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstantSettlementUnavailableError);
    expect((err as InstantSettlementUnavailableError).reason).toBe(
      'stateUsedTwice',
    );
    expect(buildSettlementProof).not.toHaveBeenCalled();
  });

  it('passes the submitter to the settlement proof, to each instant proof and to each mediator proof', async () => {
    await executeInstantSettlement(params(success));
    expect(buildSettlementProof).toHaveBeenCalledWith(
      expect.objectContaining({ submitter: SIGNER }),
    );
    expect(keyed[parties.sender.key].legStateProof).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'instantSenderAffirmation',
        submitter: SIGNER,
        legBytes: new Uint8Array([7, 7]),
        legRef: { settlementRef: REF, legId: 0 },
        check: { assetId: 7, amount: 0n },
      }),
    );
    expect(keyed[parties.receiver.key].legStateProof).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'instantReceiverAffirmation',
        submitter: SIGNER,
      }),
    );
    expect(
      keyed[parties.mediator.key].mediatorAffirmationProof,
    ).toHaveBeenCalledWith(
      expect.objectContaining({ accept: true, submitter: SIGNER }),
    );
    expect(keyless.instantSettlementProof).toHaveBeenCalledWith({
      settlementProofHex: '0xaa',
      senderProofs: ['0x01'],
      receiverProofs: ['0x02'],
      mediatorProofs: ['0x0m'],
    });
  });

  it('asks for each key once, the preferred key first', async () => {
    await executeInstantSettlement(
      params(success, {
        preferFirst: parties.mediator.key.toUpperCase().replace('0X', '0x'),
      }),
    );
    expect(withKeys.mock.calls.map((c) => c[0])).toEqual([
      parties.mediator.key,
      parties.sender.key,
      parties.receiver.key,
    ]);
  });

  it('a cancelled unlock persists nothing and sends nothing', async () => {
    withKeys.mockImplementation(
      async (account: string, op: (d: DartApi) => Promise<unknown>) => {
        if (account === parties.receiver.key)
          throw new PasswordEntryCancelledError();
        return op(keyed[account]);
      },
    );
    const p = params(success);
    await expect(executeInstantSettlement(p)).rejects.toBeInstanceOf(
      PasswordEntryCancelledError,
    );
    expect(p.submitTransaction).not.toHaveBeenCalled();
    expect(saved).toHaveLength(0);
    expect(isStateLocked(parties.sender.key, '7')).toBe(false);
  });

  it('calls the submitter with expectedSigner and the executeInstantSettlement extrinsic, and commits each party', async () => {
    const p = params(success);
    const out = await executeInstantSettlement(p);
    expect(calls).toEqual(['executeInstantSettlement']);
    expect(p.submitTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: 'confidentialAssets.executeInstantSettlement',
        expectedSigner: SIGNER,
        tx: {
          method: 'executeInstantSettlement',
          proof: '0x' + 'ff'.repeat(100),
        },
      }),
    );
    expect(out).toMatchObject({
      settlementId: REF,
      proofBytes: 100,
      proofCount: 3,
      submitter: SIGNER,
    });
    expect(out.parties).toEqual([
      expect.objectContaining({
        role: 'sender',
        status: 'committed',
        leafIndex: '20',
        commitment: pendingCommitmentOf(1),
        nullifier: parties.sender.nullifier,
        balance: 101n,
      }),
      expect.objectContaining({
        role: 'receiver',
        status: 'committed',
        leafIndex: '21',
        commitment: pendingCommitmentOf(2),
        balance: 102n,
      }),
    ]);
    expect(store.get(parties.sender.key)).toMatchObject({ leafIndex: '20' });
    expect(store.get(parties.sender.key)?.pendingUnknown).toBeUndefined();
  });

  it('returns the public record: one matched update per party, the bundle size and count', async () => {
    const out = await executeInstantSettlement(params(success));
    const record = out.chainRecord;
    expect(record.envelope.call).toBe('executeInstantSettlement');
    expect(record.proof).toEqual({ bytes: 100, count: 3 });
    expect(record.updates.map((u) => [u.label, u.kind, u.matches])).toEqual([
      ['Leg ID 0, sender', 'InstantSenderAffirmation', true],
      ['Leg ID 0, receiver', 'InstantReceiverAffirmation', true],
    ]);
    expect(record.updates[0].event).toMatchObject({ leafIndex: '20' });
    expect(record.details).toMatchObject({
      call: 'executeInstantSettlement',
      settlementId: REF,
      mediatorAcceptances: 1,
    });
    expect(() => JSON.stringify(record)).not.toThrow();
  });

  it('leaves a flagged party unmatched in the record', async () => {
    const out = await executeInstantSettlement(
      params(async () =>
        txResult([update('sender', 1, 20n), extrinsicSuccess()]),
      ),
    );
    expect(out.chainRecord.updates.map((u) => u.matches)).toEqual([true, null]);
    expect(out.chainRecord.updates[1].event).toBeNull();
  });

  it('a party without its event is flagged, not thrown', async () => {
    const out = await executeInstantSettlement(
      params(async () =>
        txResult([update('sender', 1, 20n), extrinsicSuccess()]),
      ),
    );
    expect(out.parties.map((x) => x.status)).toEqual(['committed', 'flagged']);
    expect(store.get(parties.receiver.key)?.pendingUnknown).toBe(true);
  });

  it('wraps a refusal in a block in InstantSettlementRefusedError and leaves every record spendable', async () => {
    const err = await executeInstantSettlement(
      params(refusal('InvalidProof')),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstantSettlementRefusedError);
    expect(err).toMatchObject({
      dispatchError: 'InvalidProof',
      settlementRef: REF,
      staleParties: [],
    });
    expect(queryNullifiersSpent).not.toHaveBeenCalled();
    for (const role of ['sender', 'receiver'] as const) {
      const r = store.get(parties[role].key)!;
      expect(r.pendingUnknown).toBeUndefined();
      expect(r.stale).toBeUndefined();
    }
  });

  it('on NullifierAlreadyUsed flags only the parties whose nullifier is spent', async () => {
    queryNullifiersSpent.mockResolvedValue(
      new Map([
        [parties.sender.nullifier, false],
        [parties.receiver.nullifier, true],
      ]),
    );
    const err = await executeInstantSettlement(
      params(refusal('NullifierAlreadyUsed')),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstantSettlementRefusedError);
    expect((err as InstantSettlementRefusedError).staleParties).toEqual([
      { accountPublicKey: parties.receiver.key, assetId: '7' },
    ]);
    expect(queryNullifiersSpent).toHaveBeenCalledWith(
      expect.objectContaining({
        at: '0xbe57',
        nullifiers: [parties.sender.nullifier, parties.receiver.nullifier],
      }),
    );
    expect(store.get(parties.receiver.key)?.stale).toBe(true);
    expect(store.get(parties.sender.key)?.stale).toBeUndefined();
  });

  it('an unknown outcome throws SettlementOutcomeUnknownError with the reference; every record flagged', async () => {
    const err = await executeInstantSettlement(
      params(async () => {
        throw new TransactionError({ stage: 'lost', error: 'gone' });
      }),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SettlementOutcomeUnknownError);
    expect((err as SettlementOutcomeUnknownError).settlementRef).toBe(REF);
    for (const role of ['sender', 'receiver'] as const) {
      expect(store.get(parties[role].key)).toMatchObject({
        pendingUnknown: true,
        pendingTx: { kind: expect.any(String), rootBlock: 5 },
      });
    }
  });
});
