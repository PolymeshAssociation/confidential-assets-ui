import type { SettlementDraftRecord } from '@/services/storage/draftStorage';
import { describe, expect, it, vi } from 'vitest';
import type { DartKeylessApi } from '../../dartApi';
import type { DraftProofEntry, SettlementProofsV1 } from '../draftFormat';
import { DRAFT_TYPE, PROOFS_TYPE } from '../draftFormat';
import {
  DraftProofsRefusedError,
  addProofsToDraft,
  draftProgress,
  removeProofFromDraft,
} from '../draftTracker';

const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
// Alice under the Polymesh prefix (12): the same account.
const ALICE_POLYX = '2HFAAoz9ZGHnLL84ytDhVBXggYv4avQCiS5ajtKLudRhUFrh';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const GENESIS = '0x' + 'ab'.repeat(32);
const REF = '0x' + '77'.repeat(32);
const OTHER_REF = '0x' + '78'.repeat(32);

const record = (
  over: Partial<SettlementDraftRecord> = {},
): SettlementDraftRecord => ({
  version: 1,
  draft: {
    type: DRAFT_TYPE,
    version: 1,
    genesisHash: GENESIS,
    submitter: ALICE,
    settlementRef: REF,
    settlementProof: '0xaa',
    legCount: 2,
    rootBlock: 5,
    createdAt: 1,
  },
  mediatorCounts: [1, 2],
  received: [],
  answers: [],
  savedAt: 1,
  ...over,
});

const file = (
  proofs: DraftProofEntry[],
  over: object = {},
): SettlementProofsV1 => ({
  type: PROOFS_TYPE,
  version: 1,
  genesisHash: GENESIS,
  settlementRef: REF,
  submitter: ALICE,
  proofs,
  ...over,
});

/** Proof hex `0x<leg><n>`; `0xee..` names another settlement; `0xdead` is unreadable. */
const dart = {
  readInstantProof: vi.fn(async ({ proofHex }: { proofHex: string }) => {
    if (proofHex === '0xdead') throw new Error('DecodeFailed');
    return {
      legRef: {
        settlementRef: proofHex.startsWith('0xee') ? OTHER_REF : REF,
        legId: Number(proofHex[2]),
      },
    };
  }),
} as unknown as Pick<DartKeylessApi, 'readInstantProof'>;

const sender0: DraftProofEntry = { role: 'sender', legId: 0, proof: '0x01' };
const receiver0: DraftProofEntry = {
  role: 'receiver',
  legId: 0,
  proof: '0x02',
};
const mediator0: DraftProofEntry = {
  role: 'mediator',
  legId: 0,
  mediatorIndex: 0,
  proof: '0x03',
};
const sender1: DraftProofEntry = { role: 'sender', legId: 1, proof: '0x11' };
const receiver1: DraftProofEntry = {
  role: 'receiver',
  legId: 1,
  proof: '0x12',
};
const med1 = (i: number, proof: string): DraftProofEntry => ({
  role: 'mediator',
  legId: 1,
  mediatorIndex: i,
  proof,
});

const add = (r: SettlementDraftRecord, proofs: DraftProofEntry[], over = {}) =>
  addProofsToDraft({ record: r, file: file(proofs, over), dart });

describe('draftTracker', () => {
  it('adds proofs in any order, and is complete once every slot is filled', async () => {
    let r = record();
    for (const batch of [
      [med1(1, '0x15'), receiver1],
      [mediator0],
      [sender1, med1(0, '0x14')],
      [receiver0, sender0],
    ]) {
      expect(draftProgress(r).complete).toBe(false);
      const out = await add(r, batch);
      expect(out.results.every((x) => x.ok)).toBe(true);
      r = out.record;
    }
    expect(draftProgress(r)).toMatchObject({ complete: true, missing: [] });
  });

  it('lists what is missing as text', () => {
    const p = draftProgress(
      record({ received: [sender0, mediator0, sender1] }),
    );
    expect(p.missing).toEqual([
      'leg ID 0 receiver',
      'leg ID 1 receiver',
      'leg ID 1 two mediators',
    ]);
    expect(p.slots[1]).toEqual({
      legId: 1,
      sender: true,
      receiver: false,
      mediators: 0,
      mediatorsNeeded: 2,
    });
    expect(
      draftProgress(
        record({
          received: [
            sender0,
            receiver0,
            mediator0,
            sender1,
            receiver1,
            med1(0, '0x14'),
          ],
        }),
      ).missing,
    ).toEqual(['leg ID 1 one mediator']);
  });

  it('is unknown without the mediator counts, once senders and receivers are in', () => {
    const r = record({
      mediatorCounts: undefined,
      received: [sender0, receiver0, sender1, receiver1],
    });
    expect(draftProgress(r).complete).toBe('unknown');
    expect(draftProgress({ ...r, received: [sender0] }).complete).toBe(false);
  });

  it('refuses a proof of another settlement', async () => {
    const out = await add(record(), [
      { role: 'sender', legId: 0, proof: '0xee01' },
    ]);
    expect(out.results[0]).toMatchObject({
      ok: false,
      reason: 'otherSettlement',
    });
    expect(out.record.received).toEqual([]);
  });

  it('refuses a leg the draft does not have', async () => {
    const out = await add(record(), [
      { role: 'sender', legId: 0, proof: '0x31' },
    ]);
    expect(out.results[0]).toMatchObject({ ok: false, reason: 'noSuchLeg' });
  });

  it('places a proof by the leg it names, not the file’s label', async () => {
    const out = await add(record(), [
      { role: 'sender', legId: 0, proof: '0x11' },
    ]);
    expect(out.record.received).toEqual([sender1]);
  });

  it('refuses a second sender proof for a leg, and ignores the same one again', async () => {
    const r = (await add(record(), [sender0])).record;
    const out = await add(r, [
      { role: 'sender', legId: 0, proof: '0x09' },
      sender0,
    ]);
    expect(out.results.map((x) => !x.ok && x.reason)).toEqual([
      'slotTaken',
      'duplicate',
    ]);
    expect(out.record.received).toEqual([sender0]);
  });

  it('refuses the same mediator twice, and more mediators than the leg needs', async () => {
    const r = (await add(record(), [mediator0])).record;
    const twice = await add(r, [{ ...mediator0, proof: '0x04' }]);
    expect(twice.results[0]).toMatchObject({ ok: false, reason: 'slotTaken' });
    const more = await add(r, [
      { role: 'mediator', legId: 0, mediatorIndex: 1, proof: '0x05' },
    ]);
    expect(more.results[0]).toMatchObject({
      ok: false,
      reason: 'tooManyMediators',
    });
  });

  it('marks an unreadable proof', async () => {
    const out = await add(record(), [
      { role: 'sender', legId: 0, proof: '0xdead' },
    ]);
    expect(out.results[0]).toMatchObject({ ok: false, reason: 'unreadable' });
  });

  it('refuses a whole file for another submitter, network or settlement', async () => {
    const refusal = (over: object) =>
      add(record(), [sender0], over).then(
        () => {
          throw new Error('not refused');
        },
        (e: unknown) => e as DraftProofsRefusedError,
      );
    const other = await refusal({ submitter: BOB });
    expect(other).toBeInstanceOf(DraftProofsRefusedError);
    expect(other.reason).toBe('otherSubmitter');
    expect(other.message).toBe(
      `These proofs were built for another submitter (${BOB}). They cannot be used in this draft.`,
    );
    expect(
      (await refusal({ genesisHash: '0x' + 'cd'.repeat(32) })).reason,
    ).toBe('otherNetwork');
    expect((await refusal({ settlementRef: OTHER_REF })).reason).toBe(
      'otherSettlement',
    );
    // The same account under another network prefix is the submitter.
    const ok = await add(record(), [sender0], { submitter: ALICE_POLYX });
    expect(ok.results[0].ok).toBe(true);
  });

  it('removes a proof', async () => {
    const r = (await add(record(), [sender0, receiver0])).record;
    expect(removeProofFromDraft(r, sender0).received).toEqual([receiver0]);
  });
});
