/**
 * `useSettlementDraft` with the device's storage and the real draft tracker: opening a draft
 * saves it and, once it is on chain, settles each local answer; "Check my part" reads with the
 * key held; a new answer replaces the key's earlier one; a stored answer belongs to its key and
 * is checked against the chain before it is offered; proofs from the parties are added in any
 * order; a full storage is reported, not thrown.
 */

import type {
  DraftProofEntry,
  OpenedDraft,
  SettlementDraftV1,
  SettlementProofsV1,
} from '@/services/confidential/settlement';
import {
  DRAFT_TYPE,
  PROOFS_TYPE,
  draftProgress,
} from '@/services/confidential/settlement';
import {
  bindStateChain,
  saveAccountAssetState,
} from '@/services/storage/assetStorage';
import type { SettlementDraftRecord } from '@/services/storage/draftStorage';
import {
  getDraftRecord,
  saveDraftRecord,
} from '@/services/storage/draftStorage';
import { getSettlement } from '@/services/storage/settlementStorage';
import type { HostlessHook } from '@/test/hostlessRoot';
import { renderHostlessHook } from '@/test/hostlessRoot';
import { stubLocalStorage } from '@/test/memoryStorage';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const A = { publicKey: '0x' + 'aa'.repeat(32), alias: 'A' };
const B = { publicKey: '0x' + 'bb'.repeat(32), alias: 'B' };
const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const GENESIS = '0x' + 'ab'.repeat(32);
const REF = '0x' + '77'.repeat(32);

vi.mock('@/services/confidential/dartWorkerClient', async () => {
  const { fakeUnlockSource } = await import('@/test/fakeWorker');
  const worker = fakeUnlockSource();
  return {
    dartWorker: Object.assign(worker, {
      // Keyless: a proof `0x<leg><n>` names leg `<leg>` of the draft.
      api: () => ({
        readInstantProof: async ({ proofHex }: { proofHex: string }) => ({
          legRef: {
            settlementRef: '0x' + '77'.repeat(32),
            legId: Number(proofHex[2]),
          },
        }),
      }),
    }),
  };
});
type Worker = ReturnType<typeof import('@/test/fakeWorker').fakeUnlockSource>;
const worker = async () =>
  (await import('@/services/confidential/dartWorkerClient'))
    .dartWorker as unknown as Worker;

const key = vi.hoisted(() => ({
  selected: null as { publicKey: string; alias: string } | null,
  executeWithKey: null as unknown,
}));
const effects = vi.hoisted(() => [] as string[]);
const stable = vi.hoisted(() => ({
  polymesh: { polkadotApi: {}, genesisHash: '0x' + 'ab'.repeat(32) },
  asset: {
    refreshRegisteredAssets: async () => {
      effects.push('refresh rows');
    },
    checkStateHealth: async (ids: string[]) => {
      effects.push(`check selected ${ids.join(',')}`);
    },
  },
  settlement: {
    refreshSettlements: () => {
      effects.push('refresh transfers');
    },
  },
  bounds: { getBounds: async () => ({}) },
}));
vi.mock('@/hooks/useConfidentialKey', () => ({
  useConfidentialKey: () => ({
    selectedKey: key.selected,
    executeWithKey: key.executeWithKey,
  }),
}));
vi.mock('@/hooks/usePolymesh', () => ({ usePolymesh: () => stable.polymesh }));
vi.mock('@/hooks/useAsset', () => ({ useAsset: () => stable.asset }));
vi.mock('@/hooks/useSettlement', () => ({
  useSettlement: () => stable.settlement,
}));
vi.mock('@/hooks/useKeyHolderBounds', () => ({
  useKeyHolderBounds: () => stable.bounds,
}));
vi.mock('@/services/confidential/stateHealth', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/confidential/stateHealth')
  >()),
  resolveAccountStates: async (p: {
    accountPublicKey: string;
    assetIds: string[];
  }) => {
    effects.push(`check ${p.accountPublicKey} ${p.assetIds.join(',')}`);
    return [];
  },
}));

/** The keyed services: what the draft's chain status is, and what each key builds. */
const services = vi.hoisted(() => ({
  onChain: 'absent',
  /** Whether the worker held the key when the legs were read. */
  heldAtRead: null as string | null,
  built: [] as { role: string; legId: number; proof: string }[],
  liveness: { live: true } as { live: boolean; reason?: string },
  checkedProofs: null as unknown,
}));
vi.mock('@/services/confidential/settlement', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/confidential/settlement')
  >()),
  openSettlementDraft: async (p: { draft: unknown }) => ({
    draft: p.draft,
    legs: [],
    onChain: services.onChain,
    expiresAtMs: '9999999999999',
  }),
  readDraftRoles: async () => {
    const { dartWorker } = await import(
      '@/services/confidential/dartWorkerClient'
    );
    services.heldAtRead = dartWorker.unlockedAccount();
    return [{ legId: 0, role: 'sender' }];
  },
  buildDraftProofs: async (p: { opened: { draft: SettlementDraftV1 } }) => ({
    response: {
      type: 'polymesh-confidential-settlement-proofs',
      version: 1,
      genesisHash: p.opened.draft.genesisHash,
      settlementRef: p.opened.draft.settlementRef,
      submitter: p.opened.draft.submitter,
      proofs: services.built,
    },
    handedOver: [],
  }),
  checkDraftAnswer: async (p: { proofs: unknown }) => {
    services.checkedProofs = p.proofs;
    return services.liveness;
  },
}));

const DRAFT: SettlementDraftV1 = {
  type: DRAFT_TYPE,
  version: 1,
  genesisHash: GENESIS,
  submitter: ALICE,
  settlementRef: REF,
  settlementProof: '0xaa',
  legCount: 1,
  rootBlock: 5,
  createdAt: 1,
} as SettlementDraftV1;

/** A record created here: one leg, no mediator. */
const createdHere = (
  over: Partial<SettlementDraftRecord> = {},
): SettlementDraftRecord => ({
  version: 1,
  draft: DRAFT,
  mediatorCounts: [0],
  received: [],
  answers: [],
  savedAt: 1,
  ...over,
});
const sender0: DraftProofEntry = { role: 'sender', legId: 0, proof: '0x01' };
const receiver0: DraftProofEntry = {
  role: 'receiver',
  legId: 0,
  proof: '0x02',
};
const proofsFile = (proofs: DraftProofEntry[]): SettlementProofsV1 =>
  ({
    type: PROOFS_TYPE,
    version: 1,
    genesisHash: GENESIS,
    settlementRef: REF,
    submitter: ALICE,
    proofs,
  }) as SettlementProofsV1;

type Drafts = ReturnType<
  typeof import('../useSettlementDraft').useSettlementDraft
>;

describe('useSettlementDraft', () => {
  let w: Worker;
  let storage: Storage;
  let hook: HostlessHook<Drafts>;

  const current = () => hook.current();
  const opened = (): OpenedDraft =>
    ({
      draft: DRAFT,
      legs: [],
      onChain: 'absent',
      expiresAtMs: '9999999999999',
    }) as OpenedDraft;
  /** A state of `account` handed over for this transfer. */
  const handedOver = (account: string, assetId: string) =>
    saveAccountAssetState({
      version: 1,
      accountPublicKey: account,
      assetId,
      stateBytes: '',
      leafIndex: '4',
      updatedAt: 1,
      pendingUnknown: true,
      pendingTx: {
        kind: 'InstantSenderAffirmation',
        handedOver: { settlementRef: REF, submitter: ALICE },
      },
    } as never);
  /** Draft writes fail as on a full storage. */
  const fillStorage = () => {
    const setItem = storage.setItem.bind(storage);
    storage.setItem = (k: string, v: string) => {
      if (k.includes(REF.slice(2, 10))) {
        throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
      }
      setItem(k, v);
    };
  };
  const select = async (next: typeof B) => {
    key.selected = next;
    await hook.rerender();
  };

  beforeEach(async () => {
    const { fakeExecuteWithKey } = await import('@/test/fakeWorker');
    storage = stubLocalStorage();
    bindStateChain(stable.polymesh.genesisHash);
    w = await worker();
    w.set(null);
    key.selected = A;
    // A one-operation unlock: the keys lock again when the operation ends.
    key.executeWithKey = fakeExecuteWithKey(w, {
      account: () => key.selected?.publicKey ?? null,
      keepUnlocked: () => false,
    });
    effects.length = 0;
    services.onChain = 'absent';
    services.heldAtRead = null;
    services.built = [sender0];
    services.liveness = { live: true };
    services.checkedProofs = null;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { useSettlementDraft } = await import('../useSettlementDraft');
    hook = await renderHostlessHook(useSettlementDraft);
  });
  afterEach(async () => {
    await hook.unmount();
    bindStateChain(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('open', () => {
    it('saves a draft opened here and lists it', async () => {
      const { record } = await act(() => current().openDraft(DRAFT));
      expect(record.answers).toEqual([]);
      expect(getDraftRecord(GENESIS, REF)).not.toBeNull();
      expect(current().drafts.map((d) => d.draft.settlementRef)).toEqual([REF]);
    });

    it('keeps the stored record of a draft (with its proofs) over the caller’s', async () => {
      saveDraftRecord(createdHere({ received: [sender0] }));
      const { record } = await act(() =>
        current().openDraft(DRAFT, createdHere()),
      );
      expect(record.received).toEqual([sender0]);
    });

    it('once on chain, settles each local answer: its transfer record and its states', async () => {
      saveDraftRecord(
        createdHere({
          answers: [
            { accountPublicKey: A.publicKey, proofs: [sender0], at: 1 },
            { accountPublicKey: B.publicKey, proofs: [receiver0], at: 1 },
          ],
        }),
      );
      handedOver(A.publicKey, '7');
      handedOver(B.publicKey, '8');
      services.onChain = 'Finalized';
      await act(async () => {
        await current().openDraft(DRAFT);
      });
      // The selected key's states through the asset context; another key's directly.
      expect(effects).toEqual([
        'check selected 7',
        `check ${B.publicKey} 8`,
        'refresh transfers',
        'refresh rows',
      ]);
      expect(getSettlement(REF, A.publicKey, GENESIS)?.roles).toEqual([
        'sender',
      ]);
      expect(getSettlement(REF, B.publicKey, GENESIS)?.roles).toEqual([
        'receiver',
      ]);
    });

    it('not on chain yet: settles nothing', async () => {
      saveDraftRecord(
        createdHere({
          answers: [
            { accountPublicKey: A.publicKey, proofs: [sender0], at: 1 },
          ],
        }),
      );
      handedOver(A.publicKey, '7');
      await act(async () => {
        await current().openDraft(DRAFT);
      });
      expect(effects).toEqual([]);
      expect(getSettlement(REF, A.publicKey, GENESIS)).toBeNull();
    });
  });

  it('"Check my part" reads the legs with the key held and returns its last step’s value', async () => {
    const out = await act(() =>
      current().checkMyPart(opened(), (roles) => roles.length),
    );
    expect(out).toBe(1);
    expect(services.heldAtRead).toBe(A.publicKey);
    // A one-operation unlock: locked again once it ended.
    expect(w.unlockedAccount()).toBeNull();
  });

  describe('build my proofs', () => {
    it('a new answer replaces the key’s earlier one, also in the proofs collected here', async () => {
      const earlier: DraftProofEntry = { ...sender0, proof: '0x09' };
      saveDraftRecord(
        createdHere({
          received: [earlier, receiver0],
          answers: [
            { accountPublicKey: A.publicKey, proofs: [earlier], at: 1 },
          ],
        }),
      );
      const out = await act(() =>
        current().buildMyProofs({
          opened: opened(),
          roles: [{ legId: 0, role: 'sender' } as never],
        }),
      );
      expect(out.addedHere).toBe(true);
      expect(out.saved).toBe(true);
      const stored = getDraftRecord(GENESIS, REF)!;
      expect(stored.received.map((e) => e.proof).sort()).toEqual([
        '0x01',
        '0x02',
      ]);
      expect(stored.answers).toHaveLength(1);
      expect(stored.answers[0]!.proofs).toEqual([sender0]);
      expect(effects).toContain('refresh rows');
    });

    it('a full storage is reported, and the record is returned whole', async () => {
      fillStorage();
      const out = await act(() =>
        current().buildMyProofs({
          opened: opened(),
          record: createdHere(),
          roles: [{ legId: 0, role: 'sender' } as never],
        }),
      );
      expect(out.saved).toBe(false);
      expect(out.record.received).toEqual([sender0]);
      expect(getDraftRecord(GENESIS, REF)).toBeNull();
    });

    it('refuses without a key selected', async () => {
      await select(null as never);
      await expect(
        current().buildMyProofs({ opened: opened(), roles: [] }),
      ).rejects.toThrow('Select a key first.');
    });
  });

  describe('a stored answer', () => {
    const answered = () =>
      createdHere({
        answers: [{ accountPublicKey: A.publicKey, proofs: [sender0], at: 1 }],
      });

    it('belongs to its key only', async () => {
      expect(current().answerOf(answered())?.proofs).toEqual([sender0]);
      await select(B);
      expect(current().answerOf(answered())).toBeNull();
    });

    it('is checked against the chain with its own proofs', async () => {
      services.liveness = { live: false, reason: 'outOfDate' };
      const out = await act(() => current().checkAnswer(answered()));
      expect(out).toEqual({ live: false, reason: 'outOfDate' });
      expect(services.checkedProofs).toEqual([sender0]);
    });

    it('no answer of this key: nothing to check', async () => {
      await select(B);
      const out = await act(() => current().checkAnswer(answered()));
      expect(out).toEqual({ live: true });
      expect(services.checkedProofs).toBeNull();
    });
  });

  it('adds the parties’ proofs in any order and saves the record', async () => {
    let record = createdHere();
    ({ record } = await act(() =>
      current().addProofs(record, proofsFile([{ ...receiver0 }])),
    ));
    expect(draftProgress(record).complete).toBe(false);
    const out = await act(() =>
      current().addProofs(record, proofsFile([{ ...sender0 }])),
    );
    expect(out.saved).toBe(true);
    expect(draftProgress(out.record).complete).toBe(true);
    expect(getDraftRecord(GENESIS, REF)?.received).toHaveLength(2);
  });
});
