import { fakeIndexedPendingState, pendingCommitmentOf } from '@/test/fakeTx';
import { newKeys, publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { SettlementLegDetails } from '@/types/settlement';
import type { ApiPromise } from '@polkadot/api';
import { base64Encode } from '@polkadot/util-crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DartApi } from '../../dartApi';
import { isStateLocked } from '../../stateLock';
import type { DraftLegRole, OpenedDraft } from '../answerSettlementDraft';
import {
  SettlementDraftError,
  buildDraftProofs,
  openSettlementDraft,
  readDraftRoles,
} from '../answerSettlementDraft';
import type { SettlementDraftV1 } from '../draftFormat';
import { DRAFT_TYPE, PROOFS_TYPE } from '../draftFormat';

vi.mock('../../stateHealth', () => ({ assertStateCurrent: vi.fn() }));
vi.mock('@/utils/curveTreeQueries', () => ({
  readAccountLeafPathInputs: vi.fn(async () => ({})),
}));
vi.mock('../../finalizedBlock', () => ({
  readFinalizedBlock: vi.fn(async () => ({
    hash: '0xf1',
    number: 100,
    now: 1_000n,
  })),
}));
const settlementStatus = vi.fn(async () => 'absent');
vi.mock('../../chainReads', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../chainReads')>()),
  readSettlementStatus: () => settlementStatus(),
}));
vi.mock('../draftChain', () => ({
  rootExpiresAt: vi.fn(async () => 5_000n),
}));

vi.mock('../../stateAfterProof', () => ({
  stateAfterProof: (sent: { free(): void }, bytes: Uint8Array) => {
    sent.free();
    return fakeIndexedPendingState(bytes[0]);
  },
}));

const DID = '0x' + '42'.repeat(32);
const SUBMITTER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const GENESIS = '0x' + 'ab'.repeat(32);
const REF = '0x' + '77'.repeat(32);

const draft: SettlementDraftV1 = {
  type: DRAFT_TYPE,
  version: 1,
  genesisHash: GENESIS,
  submitter: SUBMITTER,
  settlementRef: REF,
  settlementProof: '0xaa',
  legCount: 2,
  rootBlock: 5,
  createdAt: 1,
};
const legDetails = (
  legId: number,
  assetId: string,
  roles: SettlementLegDetails['roles'],
): SettlementLegDetails => ({
  legId,
  assetId,
  amount: '0',
  senderEncryptionKey: null,
  receiverEncryptionKey: null,
  roles,
});

describe('openSettlementDraft', () => {
  const read = (over: object = {}) => ({
    readSettlementProof: vi.fn(async () => ({
      settlementRef: REF,
      legCount: 2,
      rootBlock: 5,
      memoText: 'hello',
      legs: [new Uint8Array([1]), new Uint8Array([2])],
      ...over,
    })),
  });
  const api = {} as ApiPromise;

  it('refuses a draft of another chain', async () => {
    const dart = read();
    const err = await openSettlementDraft({
      draft,
      genesisHash: '0x' + 'cd'.repeat(32),
      polkadotApi: api,
      dart,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SettlementDraftError);
    expect((err as SettlementDraftError).reason).toBe('wrongChain');
    expect(dart.readSettlementProof).not.toHaveBeenCalled();
  });

  it('refuses a draft whose fields differ from its proof', async () => {
    for (const over of [
      { settlementRef: '0x' + '78'.repeat(32) },
      { legCount: 1, legs: [new Uint8Array([1])] },
      { rootBlock: 6 },
    ]) {
      await expect(
        openSettlementDraft({
          draft,
          genesisHash: GENESIS,
          polkadotApi: api,
          dart: read(over),
        }),
      ).rejects.toMatchObject({ reason: 'proofMismatch' });
    }
  });

  it('reads the legs, memo, status and expiry', async () => {
    const opened = await openSettlementDraft({
      draft,
      genesisHash: GENESIS,
      polkadotApi: api,
      dart: read(),
    });
    expect(opened).toMatchObject({
      memoText: 'hello',
      onChain: 'absent',
      expiresAtMs: '5000',
    });
    expect(opened.legs).toHaveLength(2);
  });
});

describe('readDraftRoles', () => {
  it('decrypts only the legs with a role, and lists a mediator with its index', async () => {
    const decryptLegAsParty = vi.fn(async ({ legBytes }) =>
      legBytes[0] === 1
        ? {
            leg: { role: 'Sender', assetId: 7, amount: 5n },
            ownEncryptionKey: '0x01',
          }
        : null,
    );
    const decryptLegAsKeyHolder = vi.fn(async () => ({
      role: 'Mediator',
      roleIndex: 1,
      assetId: 8,
      amount: 9n,
    }));
    const dart = {
      scanLegs: vi.fn(async () => ({
        results: [
          { ok: true, role: 'Sender' },
          { ok: true },
          { ok: true, mediatorIndex: 1 },
          { ok: false, code: 'DecodeFailed' },
        ],
      })),
      decryptLegAsParty,
      decryptLegAsKeyHolder,
    } as unknown as DartApi;
    const roles = await readDraftRoles({
      opened: {
        legs: [1, 2, 3, 4].map((b) => new Uint8Array([b])),
      },
      dart,
      resolveBounds: async () => ({ maxAmount: null }),
    });
    expect(roles.map((r) => [r.legId, r.role, r.mediatorIndex])).toEqual([
      [0, 'sender', undefined],
      [2, 'mediator', 1],
    ]);
    expect(decryptLegAsParty).toHaveBeenCalledTimes(2);
  });
});

describe('buildDraftProofs', () => {
  const party = {} as {
    key: string;
    record: AccountAssetStateRecord;
    record8: AccountAssetStateRecord;
  };
  beforeAll(() => {
    const keys = newKeys();
    party.key = publicKeysOf(keys).accountPublicKey;
    const make = (assetId: number) => {
      const registration = keys.accountAssetRegistration(assetId, DID);
      const state = registration.accountAssetState();
      registration.free();
      state.setLeafIndex(4n);
      const record: AccountAssetStateRecord = {
        version: 1,
        accountPublicKey: party.key,
        assetId: String(assetId),
        stateBytes: base64Encode(state.toBytes()),
        leafIndex: '4',
        updatedAt: 1,
      };
      state.free();
      return record;
    };
    party.record = make(7);
    party.record8 = make(8);
    keys.clear();
  });

  let calls: string[];
  let store: Map<string, AccountAssetStateRecord>;
  let dart: DartApi;
  const opened = (over: Partial<OpenedDraft> = {}): OpenedDraft => ({
    draft,
    legs: [new Uint8Array([1]), new Uint8Array([2])],
    onChain: 'absent',
    expiresAtMs: '5000',
    ...over,
  });
  const roles: DraftLegRole[] = [
    { legId: 0, role: 'sender', leg: legDetails(0, '7', ['sender']) },
    { legId: 1, role: 'receiver', leg: legDetails(1, '8', ['receiver']) },
    {
      legId: 1,
      role: 'mediator',
      mediatorIndex: 0,
      leg: legDetails(1, '8', ['receiver', 'mediator']),
    },
  ];

  beforeEach(() => {
    calls = [];
    store = new Map([
      ['7', party.record],
      ['8', party.record8],
    ]);
    dart = {
      accountLeafPath: vi.fn(async () => ({ pathBytes: new Uint8Array([1]) })),
      legStateProof: vi.fn(async (args: { kind: string; legRef: object }) => {
        calls.push(`proof:${args.kind}`);
        const n = args.kind === 'instantSenderAffirmation' ? 1 : 2;
        return {
          proofHex: `0x0${n}`,
          transition: {
            kind:
              n === 1
                ? 'InstantSenderAffirmation'
                : 'InstantReceiverAffirmation',
            rootBlock: 50,
          },
          publicValues: {
            nullifier: pendingCommitmentOf(10 + n),
            updatedCommitment: pendingCommitmentOf(n),
          },
          stateBytes: new Uint8Array([n]),
        };
      }),
      mediatorAffirmationProof: vi.fn(async () => {
        calls.push('proof:mediator');
        return { proofHex: '0x0d' };
      }),
    } as unknown as DartApi;
  });

  const run = (over: Partial<Parameters<typeof buildDraftProofs>[0]> = {}) =>
    buildDraftProofs({
      opened: opened(),
      roles,
      accountPublicKey: party.key,
      polkadotApi: {} as ApiPromise,
      dart,
      readState: (_a, assetId) => store.get(assetId) ?? null,
      persistState: (r) => {
        calls.push(`save:${r.assetId}`);
        store.set(r.assetId, r);
      },
      ...over,
    });

  it('passes the draft’s submitter to every proof', async () => {
    const built = await run();
    for (const call of vi.mocked(dart.legStateProof).mock.calls) {
      expect(call[0].submitter).toBe(SUBMITTER);
    }
    for (const call of vi.mocked(dart.mediatorAffirmationProof).mock.calls) {
      expect(call[0].submitter).toBe(SUBMITTER);
    }
    expect(built.response).toEqual({
      type: PROOFS_TYPE,
      version: 1,
      genesisHash: GENESIS,
      settlementRef: REF,
      submitter: SUBMITTER,
      proofs: [
        { role: 'sender', legId: 0, proof: '0x01' },
        { role: 'receiver', legId: 1, proof: '0x02' },
        { role: 'mediator', legId: 1, mediatorIndex: 0, proof: '0x0d' },
      ],
    });
    expect(built.handedOver).toEqual([
      expect.objectContaining({
        assetId: '7',
        role: 'sender',
        nullifier: pendingCommitmentOf(11),
      }),
      expect.objectContaining({ assetId: '8', role: 'receiver' }),
    ]);
  });

  it('saves every state as handed over before returning a proof', async () => {
    await run();
    expect(calls).toEqual([
      'proof:instantSenderAffirmation',
      'proof:instantReceiverAffirmation',
      'save:7',
      'save:8',
      'proof:mediator',
    ]);
    for (const id of ['7', '8']) {
      const saved = store.get(id)!;
      expect(saved.pendingUnknown).toBe(true);
      expect(saved.awaitingSignature).toBeUndefined();
      expect(saved.pendingTx).toEqual({
        kind:
          id === '7'
            ? 'InstantSenderAffirmation'
            : 'InstantReceiverAffirmation',
        rootBlock: 50,
        handedOver: { settlementRef: REF, submitter: SUBMITTER },
      });
      expect(saved.pendingTx).not.toHaveProperty('mortalUntilBlock');
    }
    expect(isStateLocked(party.key, '7')).toBe(false);
  });

  it('a failed save restores the records and returns no proof', async () => {
    let saves = 0;
    const err = await run({
      persistState: (r) => {
        saves += 1;
        if (saves === 2) throw new Error('QuotaExceededError');
        store.set(r.assetId, r);
      },
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(store.get('7')).toBe(party.record);
    expect(store.get('8')).toBe(party.record8);
    expect(dart.mediatorAffirmationProof).not.toHaveBeenCalled();
  });

  it('a failed mediator proof restores the records', async () => {
    vi.mocked(dart.mediatorAffirmationProof).mockRejectedValueOnce(
      Object.assign(new Error('x'), {
        name: 'DartWasmError',
        code: 'InvalidInput',
      }),
    );
    await expect(run()).rejects.toMatchObject({ code: 'InvalidInput' });
    expect(store.get('7')).toBe(party.record);
    expect(store.get('8')).toBe(party.record8);
  });

  it('a key that is sender and receiver of one asset is refused before any proof', async () => {
    const err = await run({
      roles: [
        { legId: 0, role: 'sender', leg: legDetails(0, '7', ['sender']) },
        { legId: 1, role: 'receiver', leg: legDetails(1, '7', ['receiver']) },
      ],
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SettlementDraftError);
    expect((err as SettlementDraftError).reason).toBe('stateUsedTwice');
    expect(dart.legStateProof).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('accept is always true for a mediator proof', async () => {
    await run({ roles: [roles[2]] });
    expect(
      vi.mocked(dart.mediatorAffirmationProof).mock.calls[0][0],
    ).toMatchObject({ accept: true, legRef: { settlementRef: REF, legId: 1 } });
    // A mediator alone spends no state.
    expect(calls).toEqual(['proof:mediator']);
  });

  it('refuses a draft already on chain, or expired, before any proof', async () => {
    await expect(
      run({ opened: opened({ onChain: 'Finalized' }) }),
    ).rejects.toMatchObject({ reason: 'alreadyOnChain' });
    await expect(
      run({ opened: opened({ expiresAtMs: '999' }) }),
    ).rejects.toMatchObject({ reason: 'expired' });
    expect(calls).toEqual([]);
  });
});
