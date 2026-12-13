import {
  TransactionError,
  TransactionOutcomeUnknownError,
} from '@/services/transaction/outcome';
import type { TransactionResult } from '@/services/transaction/types';
import {
  extrinsicFailed,
  extrinsicSuccess,
  fakeApi,
  instantAffirmationUpdated,
} from '@/test/fakeEvents';
import { txResult } from '@/test/fakeTx';
import { hex32 } from '@/test/hex';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import type { EventRecord } from '@polkadot/types/interfaces';
import { base64Encode } from '@polkadot/util-crypto';
import type { AccountAssetState } from '@polymesh/dart-wasm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isStateLocked } from '../../stateLock';
import { SettlementOutcomeUnknownError } from '../createSettlement';
import type { DraftProofEntry } from '../draftFormat';
import { InstantSettlementRefusedError } from '../executeInstantSettlement';
import type { SubmitBundleParams } from '../submitInstantSettlementBundle';
import {
  BundleIncompleteError,
  BundleRefusedLocallyError,
  submitInstantSettlementBundle,
} from '../submitInstantSettlementBundle';

vi.mock('../../finalizedBlock', () => ({
  readFinalizedBlock: vi.fn(async () => ({
    hash: '0xf1',
    number: 100,
    now: 1_000n,
  })),
}));
vi.mock('../../chainReads', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../chainReads')>()),
  readSettlementStatus: vi.fn(async () => 'absent'),
}));
vi.mock('../draftChain', () => ({
  rootExpiresAt: vi.fn(async () => 5_000n),
}));
const spent = new Set<string>();
const queryNullifiersSpent = vi.fn(
  async ({ nullifiers }: { nullifiers: string[] }) =>
    new Map(nullifiers.map((n) => [n, spent.has(n)])),
);
vi.mock('../../nullifierSpent', () => ({
  queryNullifiersSpent: (args: { nullifiers: string[] }) =>
    queryNullifiersSpent(args),
}));

const REF = '0x' + '77'.repeat(32);
const SUBMITTER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ACCOUNT = '0x' + 'aa'.repeat(32);
const N_SENDER = hex32('a1');
const N_RECEIVER = hex32('a2');
const C_SENDER = hex32('c1');
const C_RECEIVER = hex32('c2');

const proofs: DraftProofEntry[] = [
  { role: 'mediator', legId: 0, mediatorIndex: 0, proof: '0x03' },
  { role: 'receiver', legId: 0, proof: '0x02' },
  { role: 'sender', legId: 0, proof: '0x01' },
];

/** A fake state: [1] committed, [2] with the receiver's pending update, [3] after the commit. */
function restoreState(stateBytes: string): AccountAssetState {
  let phase = stateBytes === base64Encode(new Uint8Array([2])) ? 2 : 1;
  const state = {
    toBytes: () => new Uint8Array([phase]),
    leafIndex: () => (phase === 3 ? 21n : 4n),
    pendingCommitment: () => (phase === 2 ? C_RECEIVER : undefined),
    commitPendingState: (index: bigint, commitment: string) => {
      if (phase !== 2 || commitment !== C_RECEIVER || index !== 21n) {
        throw new Error('CommitmentMismatch');
      }
      phase = 3;
    },
    free: () => {},
  };
  return state as unknown as AccountAssetState;
}

const handedOver: AccountAssetStateRecord = {
  version: 1,
  accountPublicKey: ACCOUNT,
  assetId: '7',
  stateBytes: base64Encode(new Uint8Array([2])),
  leafIndex: '4',
  pendingUnknown: true,
  pendingTx: {
    kind: 'InstantReceiverAffirmation',
    rootBlock: 50,
    handedOver: { settlementRef: REF, submitter: SUBMITTER },
  },
  updatedAt: 1,
};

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
        MediatorAffirmed: {
          is: (e: { method: string }) => e.method === 'MediatorAffirmed',
        },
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
  } as unknown as ApiPromise;
}

const update = (role: 'sender' | 'receiver') =>
  instantAffirmationUpdated({
    role,
    settlementRef: REF,
    legId: 0,
    leafIndex: role === 'sender' ? 20n : 21n,
    commitment: role === 'sender' ? C_SENDER : C_RECEIVER,
    nullifier: role === 'sender' ? N_SENDER : N_RECEIVER,
  });
const success = async () =>
  txResult([update('receiver'), update('sender'), extrinsicSuccess()]);

describe('submitInstantSettlementBundle', () => {
  let calls: string[];
  let store: Map<string, AccountAssetStateRecord>;
  let saved: AccountAssetStateRecord[];
  let dart: SubmitBundleParams['dart'];

  beforeEach(() => {
    calls = [];
    saved = [];
    spent.clear();
    queryNullifiersSpent.mockClear();
    store = new Map([['7', handedOver]]);
    dart = {
      readSettlementProof: vi.fn(async () => ({
        settlementRef: REF,
        legCount: 1,
        rootBlock: 5,
        memoText: 'rent',
        legs: [new Uint8Array([1])],
      })),
      readInstantProof: vi.fn(
        async ({ role }: { role: 'sender' | 'receiver' | 'mediator' }) =>
          role === 'mediator'
            ? { legRef: { settlementRef: REF, legId: 0 } }
            : {
                legRef: { settlementRef: REF, legId: 0 },
                nullifier: role === 'sender' ? N_SENDER : N_RECEIVER,
                updatedCommitment: role === 'sender' ? C_SENDER : C_RECEIVER,
                updateKind:
                  role === 'sender'
                    ? ('InstantSenderAffirmation' as const)
                    : ('InstantReceiverAffirmation' as const),
                rootBlock: 50,
              },
      ),
      instantSettlementProof: vi.fn(async () => ({
        proofHex: '0x' + 'ff'.repeat(100),
        settlementRef: REF,
        legCount: 1,
      })),
      readInstantSettlementProof: vi.fn(async () => ({
        settlementRef: REF,
        legCount: 1,
      })),
    } as unknown as SubmitBundleParams['dart'];
  });

  const params = (
    submit: () => Promise<TransactionResult>,
    over: Partial<SubmitBundleParams> = {},
  ) => {
    const submitTransaction = vi.fn(async () => {
      // Nothing is written before or at signing.
      calls.push(`submit(saved=${saved.length})`);
      return submit();
    });
    return {
      source: { settlementProofHex: '0xaa', proofs },
      settlementRef: REF,
      submitter: SUBMITTER,
      polkadotApi: api(calls),
      dart,
      submitTransaction,
      localAccounts: [ACCOUNT],
      missing: ['leg ID 0 one mediator'],
      listStates: () => [...store.values()],
      readState: (_a: string, assetId: string) => store.get(assetId) ?? null,
      persistState: (r: AccountAssetStateRecord) => {
        saved.push(r);
        store.set(r.assetId, r);
      },
      restoreState,
      ...over,
    } satisfies SubmitBundleParams;
  };

  it('an incomplete set is refused before anything is sent', async () => {
    vi.mocked(dart.instantSettlementProof).mockRejectedValueOnce(
      Object.assign(new Error('Leg 0 has 1 mediators, but 0 ...'), {
        name: 'DartWasmError',
        code: 'InvalidInput',
      }),
    );
    const p = params(success, {
      source: { settlementProofHex: '0xaa', proofs: proofs.slice(1) },
    });
    const err = await submitInstantSettlementBundle(p).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BundleIncompleteError);
    expect((err as Error).message).toBe(
      'Not complete yet. Missing: leg ID 0 one mediator.',
    );
    expect((err as BundleIncompleteError).detail).toContain('Leg 0');
    expect(p.submitTransaction).not.toHaveBeenCalled();
  });

  it('a spent party state is refused before anything is sent', async () => {
    spent.add(N_RECEIVER);
    const p = params(success);
    const err = await submitInstantSettlementBundle(p).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BundleRefusedLocallyError);
    expect(err).toMatchObject({
      reason: 'partyStateSpent',
      legId: 0,
      role: 'receiver',
    });
    expect(p.submitTransaction).not.toHaveBeenCalled();
  });

  it('calls the submitter with expectedSigner and writes nothing before signing', async () => {
    const p = params(success);
    await submitInstantSettlementBundle(p);
    expect(p.submitTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: 'confidentialAssets.executeInstantSettlement',
        expectedSigner: SUBMITTER,
        tx: {
          method: 'executeInstantSettlement',
          proof: '0x' + 'ff'.repeat(100),
        },
      }),
    );
    expect(calls).toEqual(['executeInstantSettlement', 'submit(saved=0)']);
    expect(dart.instantSettlementProof).toHaveBeenCalledWith({
      settlementProofHex: '0xaa',
      senderProofs: ['0x01'],
      receiverProofs: ['0x02'],
      mediatorProofs: ['0x03'],
    });
  });

  it('success commits a local party from its own event', async () => {
    const out = await submitInstantSettlementBundle(params(success));
    expect(out.localParties).toEqual([
      expect.objectContaining({
        accountPublicKey: ACCOUNT,
        assetId: '7',
        role: 'receiver',
        status: 'committed',
      }),
    ]);
    const record = store.get('7')!;
    expect(record.leafIndex).toBe('21');
    expect(record.pendingUnknown).toBeUndefined();
    expect(record.pendingTx).toBeUndefined();
    expect(out).toMatchObject({
      settlementId: REF,
      proofBytes: 100,
      proofCount: 3,
      submitter: SUBMITTER,
    });
    expect(out.chainRecord.updates.map((u) => [u.label, u.matches])).toEqual([
      ['Leg ID 0, receiver', true],
      ['Leg ID 0, sender', true],
    ]);
    expect(isStateLocked(ACCOUNT, '7')).toBe(false);
  });

  it('a refusal leaves a local party handed over', async () => {
    const p = params(async () => {
      throw new TransactionError(
        { stage: 'included', events: [extrinsicFailed('InvalidProof')] },
        'Refused',
      );
    });
    const err = await submitInstantSettlementBundle(p).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstantSettlementRefusedError);
    expect(err).toMatchObject({
      dispatchError: 'InvalidProof',
      settlementRef: REF,
      staleParties: [],
    });
    expect(saved).toEqual([]);
    expect(store.get('7')).toBe(handedOver);
  });

  it('an unknown outcome leaves it handed over and throws with the reference', async () => {
    const p = params(async () => {
      throw new TransactionError({ stage: 'lost', error: 'dropped' });
    });
    const err = await submitInstantSettlementBundle(p).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SettlementOutcomeUnknownError);
    expect(err).toBeInstanceOf(TransactionOutcomeUnknownError);
    expect((err as SettlementOutcomeUnknownError).settlementRef).toBe(REF);
    expect(saved).toEqual([]);
  });

  it('a never-sent submission is rethrown with nothing written', async () => {
    const cancelled = new Error('Cancelled');
    const p = params(async () => {
      throw cancelled;
    });
    await expect(submitInstantSettlementBundle(p)).rejects.toBe(cancelled);
    expect(saved).toEqual([]);
  });

  it('a bundle file is submitted without the party checks', async () => {
    const p = params(
      async () =>
        txResult([
          update('receiver'),
          update('sender'),
          {
            event: {
              section: 'confidentialAssets',
              method: 'MediatorAffirmed',
              data: {},
            },
          } as unknown as EventRecord,
          extrinsicSuccess(),
        ]),
      { source: { bundleHex: '0x' + 'ee'.repeat(10) } },
    );
    const out = await submitInstantSettlementBundle(p);
    expect(dart.readInstantSettlementProof).toHaveBeenCalled();
    expect(dart.readInstantProof).not.toHaveBeenCalled();
    expect(queryNullifiersSpent).not.toHaveBeenCalled();
    expect(p.submitTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ expectedSigner: SUBMITTER }),
    );
    expect(out.proofCount).toBe(3);
    expect(out.chainRecord.updates).toHaveLength(2);
    // Its local parties are not known here: the state check settles them.
    expect(out.localParties).toEqual([]);
  });

  it('refuses a bundle file of another settlement', async () => {
    vi.mocked(dart.readInstantSettlementProof).mockResolvedValueOnce({
      settlementRef: hex32('99'),
      legCount: 1,
    });
    const p = params(success, { source: { bundleHex: '0xee' } });
    await expect(submitInstantSettlementBundle(p)).rejects.toMatchObject({
      reason: 'otherSettlement',
    });
    expect(p.submitTransaction).not.toHaveBeenCalled();
  });
});
