import type { AccountAssetStateRecord } from '@/types/asset';
import { describe, expect, it, vi } from 'vitest';
import type { AnswerStateView } from '../answerLiveness';
import { answerLiveness, checkDraftAnswer } from '../answerLiveness';
import type { DraftProofEntry } from '../draftFormat';

const REF = '0x' + 'aa'.repeat(32);
const OTHER_REF = '0x' + 'bb'.repeat(32);
const C1 = '0x' + 'c1'.repeat(32);
const C2 = '0x' + 'c2'.repeat(32);
const ACCOUNT = '0x' + '11'.repeat(32);

const handedOver = (c: string, over: Partial<AnswerStateView> = {}) => ({
  handedOverRef: REF,
  pendingCommitment: c,
  stale: false,
  shelvedCommitments: [],
  ...over,
});

describe('answerLiveness', () => {
  it('is live while every state is still handed over for this transfer with the same update', () => {
    expect(
      answerLiveness({
        settlementRef: REF.toUpperCase().replace('0X', '0x'),
        proofCommitments: [C1, C2],
        states: [
          handedOver(C1),
          handedOver(C2.toUpperCase().replace('0X', '0x')),
        ],
      }),
    ).toEqual({ live: true });
  });

  it('is live with no state proof (a mediator-only answer)', () => {
    expect(
      answerLiveness({ settlementRef: REF, proofCommitments: [], states: [] }),
    ).toEqual({ live: true });
  });

  it('is withdrawn when the update is on the shelf (Withdraw proof)', () => {
    expect(
      answerLiveness({
        settlementRef: REF,
        proofCommitments: [C1],
        states: [{ stale: false, shelvedCommitments: [C1] }],
      }),
    ).toEqual({ live: false, reason: 'withdrawn' });
  });

  it('is out of date when the state moved on (updated, expired, committed)', () => {
    expect(
      answerLiveness({
        settlementRef: REF,
        proofCommitments: [C1],
        states: [{ stale: false, shelvedCommitments: [] }],
      }),
    ).toEqual({ live: false, reason: 'outOfDate' });
  });

  it('is out of date when the chain showed the state spent by something else (stale)', () => {
    expect(
      answerLiveness({
        settlementRef: REF,
        proofCommitments: [C1],
        states: [handedOver(C1, { stale: true })],
      }),
    ).toEqual({ live: false, reason: 'outOfDate' });
  });

  it('is out of date when the state holds another update, or is handed over for another transfer', () => {
    expect(
      answerLiveness({
        settlementRef: REF,
        proofCommitments: [C1],
        states: [handedOver(C2)],
      }).live,
    ).toBe(false);
    expect(
      answerLiveness({
        settlementRef: REF,
        proofCommitments: [C1],
        states: [handedOver(C1, { handedOverRef: OTHER_REF })],
      }).live,
    ).toBe(false);
  });

  it('says withdrawn when one proof was withdrawn and another is out of date', () => {
    expect(
      answerLiveness({
        settlementRef: REF,
        proofCommitments: [C1, C2],
        states: [{ stale: false, shelvedCommitments: [C1] }],
      }),
    ).toEqual({ live: false, reason: 'withdrawn' });
  });
});

describe('checkDraftAnswer', () => {
  const sender: DraftProofEntry = { role: 'sender', legId: 0, proof: '0x01' };
  const mediator: DraftProofEntry = {
    role: 'mediator',
    legId: 0,
    mediatorIndex: 0,
    proof: '0x02',
  };
  const rec = (assetId: string, ref?: string) =>
    ({
      assetId,
      ...(ref
        ? {
            pendingUnknown: true,
            pendingTx: {
              kind: 'InstantSenderAffirmation',
              rootBlock: 1,
              handedOver: { settlementRef: ref, submitter: 'x' },
            },
          }
        : {}),
    }) as unknown as AccountAssetStateRecord;

  it('reads no proof and asks no chain for a mediator-only answer', async () => {
    const dart = { readInstantProof: vi.fn() };
    const resolve = vi.fn();
    expect(
      await checkDraftAnswer({
        settlementRef: REF,
        accountPublicKey: ACCOUNT,
        proofs: [mediator],
        dart,
        resolve,
        listStates: () => [],
      }),
    ).toEqual({ live: true });
    expect(dart.readInstantProof).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
  });

  it('resolves the states handed over for this transfer first, then compares', async () => {
    const dart = {
      readInstantProof: vi.fn().mockResolvedValue({
        legRef: { settlementRef: REF, legId: 0 },
        updatedCommitment: C1,
      }),
    };
    // Before the check the state is handed over; the resolver finds its nullifier spent by
    // something else and marks it stale.
    let stale = false;
    const resolve = vi.fn(async () => {
      stale = true;
    });
    const out = await checkDraftAnswer({
      settlementRef: REF,
      accountPublicKey: ACCOUNT,
      proofs: [sender, mediator],
      dart,
      resolve,
      listStates: () => [rec('7', REF), rec('8', OTHER_REF), rec('9')],
      viewOf: (r) =>
        r.assetId === '7'
          ? handedOver(C1, { stale })
          : { stale: false, shelvedCommitments: [] },
    });
    expect(dart.readInstantProof).toHaveBeenCalledWith({
      role: 'sender',
      proofHex: '0x01',
    });
    expect(resolve).toHaveBeenCalledWith(['7']);
    expect(out).toEqual({ live: false, reason: 'outOfDate' });
  });

  it('is live when the state is still handed over after the check', async () => {
    const out = await checkDraftAnswer({
      settlementRef: REF,
      accountPublicKey: ACCOUNT,
      proofs: [sender],
      dart: {
        readInstantProof: vi.fn().mockResolvedValue({
          legRef: { settlementRef: REF, legId: 0 },
          updatedCommitment: C1,
        }),
      },
      resolve: async () => {},
      listStates: () => [rec('7', REF)],
      viewOf: () => handedOver(C1),
    });
    expect(out).toEqual({ live: true });
  });

  it('skips the chain when nothing is handed over, and finds a withdrawal', async () => {
    const resolve = vi.fn();
    const out = await checkDraftAnswer({
      settlementRef: REF,
      accountPublicKey: ACCOUNT,
      proofs: [sender],
      dart: {
        readInstantProof: vi.fn().mockResolvedValue({
          legRef: { settlementRef: REF, legId: 0 },
          updatedCommitment: C1,
        }),
      },
      resolve,
      listStates: () => [rec('7')],
      viewOf: () => ({ stale: false, shelvedCommitments: [C1] }),
    });
    expect(resolve).not.toHaveBeenCalled();
    expect(out).toEqual({ live: false, reason: 'withdrawn' });
  });

  it('counts an unreadable proof as out of date', async () => {
    const out = await checkDraftAnswer({
      settlementRef: REF,
      accountPublicKey: ACCOUNT,
      proofs: [sender],
      dart: { readInstantProof: vi.fn().mockRejectedValue(new Error('bad')) },
      resolve: async () => {},
      listStates: () => [],
    });
    expect(out).toEqual({ live: false, reason: 'outOfDate' });
  });
});
