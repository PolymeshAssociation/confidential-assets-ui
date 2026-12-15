import {
  BANNED_PRIVACY_WORDING,
  expectCopyClean,
  stringExports,
} from '@/test/copyRules';
import { describe, expect, it } from 'vitest';
import {
  addProofReason,
  beforeBuilding,
  buildButton,
  draftDeadlineLine,
  expiredLine,
  handedOverRow,
  incomplete,
  otherSubmitter,
  partyStateSpent,
  progressText,
  recoveryHandedOver,
  roleLine,
  selectOrGiveBundle,
  selectSubmitter,
  settledLine,
  stepBundling,
  stepProof,
  stepSettlementProof,
  stepSigning,
  withdrawConfirm,
} from '../draftCopy';

const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

describe('draft copy', () => {
  it('role lines', () => {
    expect(roleLine(0, 'sender', '5', 'SEUR')).toBe(
      'Leg ID 0: you send 5 SEUR.',
    );
    expect(roleLine(1, 'receiver', '2.5', 'SEUR')).toBe(
      'Leg ID 1: you receive 2.5 SEUR.',
    );
    expect(roleLine(2, 'mediator', '7', 'X')).toBe(
      'Leg ID 2: you are a mediator of a transfer of 7 X.',
    );
  });

  it('building and submitting name the submitter', () => {
    expect(beforeBuilding(ALICE)).toBe(
      `Building your proof agrees to exactly this leg, in this transfer, submitted by ${ALICE}. If the legs or the submitter are changed, your proof no longer fits and the chain refuses it (InvalidProof).`,
    );
    expect(buildButton(ALICE)).toBe(`Build my proofs for ${ALICE}`);
    expect(selectSubmitter(ALICE)).toBe(
      `Select ${ALICE} in your wallet to submit. These proofs were built for it and no other account can submit them.`,
    );
    expect(selectOrGiveBundle(ALICE)).toBe(
      `Select ${ALICE} in your wallet to submit, or give it the bundle.`,
    );
    expect(otherSubmitter(ALICE)).toBe(
      `These proofs were built for another submitter (${ALICE}). They cannot be used in this draft.`,
    );
  });

  it('handed-over state lines', () => {
    expect(handedOverRow('Bob', '0x1234', '14:05')).toBe(
      'Proof handed over. A proof spending this balance was given to Bob for transfer 0x1234. The balance is kept as it is until the chain shows the transfer, or the proof expires (about 14:05).',
    );
    expect(handedOverRow('Bob', '0x1234', null)).toBe(
      'Proof handed over. A proof spending this balance was given to Bob for transfer 0x1234. The balance is kept as it is until the chain shows the transfer, or the proof expires.',
    );
    expect(withdrawConfirm('Bob')).toBe(
      'Withdraw your proof? This browser frees the balance for other transfers. It cannot take the proof back: Bob can still submit it until it expires. If that happens, this state is brought up to date.',
    );
    expect(settledLine('0x12')).toBe(
      'Transfer 0x12 settled. Your balance is up to date.',
    );
    expect(recoveryHandedOver('Bob')).toBe(
      'This device holds a proof for this asset that was handed to Bob and has not been submitted. Recovering replaces the saved state. If the proof is submitted later, recover again.',
    );
    expect(expiredLine('Bob')).toBe(
      'The proof handed to Bob expired without being submitted. The balance is free again.',
    );
  });

  it('collecting', () => {
    expect(partyStateSpent(0, 'sender')).toBe(
      'The party of leg ID 0 (sender) has already updated that balance. Ask them for a new proof.',
    );
    expect(incomplete(['leg ID 0 receiver', 'leg ID 1 one mediator'])).toBe(
      'Not complete yet. Missing: leg ID 0 receiver, leg ID 1 one mediator.',
    );
    expect(progressText(3, 5)).toBe('3 of 5 proofs');
    expect(progressText(1, null)).toBe('1 proof');
    expect(addProofReason('slotTaken')).toMatch(/Remove it first/);
  });

  it('processing lines', () => {
    expect(stepProof(0, 'receiver')).toBe('Proof for leg ID 0 as receiver…');
    expect(stepSettlementProof('Ann')).toBe(
      'Building the settlement proof for Ann…',
    );
    expect(stepBundling(3)).toBe('Bundling 3 proofs…');
    expect(stepSigning('Ann')).toBe(
      'Sign in your wallet as Ann. Waiting for the block to be finalized…',
    );
  });
});

describe('draft copy wording', () => {
  it('uses none of the banned privacy words', async () => {
    const copy = await import('../draftCopy');
    const strings = stringExports(copy);
    expect(strings.length).toBeGreaterThan(20);
    expectCopyClean(strings, BANNED_PRIVACY_WORDING);
  });

  describe('draftDeadlineLine', () => {
    const NOW = 1_000_000;
    it('an open draft gives its deadline', () => {
      const line = draftDeadlineLine(String(NOW + 60_000), NOW);
      expect(line.expired).toBe(false);
      expect(line.text).toMatch(/^Can be submitted until about .+\.$/);
    });
    it('a past deadline says when it expired and that it cannot be submitted', () => {
      const line = draftDeadlineLine(String(NOW - 60_000), NOW);
      expect(line.expired).toBe(true);
      expect(line.text).toMatch(
        /^It expired at about .+\. The chain no longer accepts its settlement proof, so it cannot be submitted\. To make this transfer, start a new draft\.$/,
      );
    });
    it('a root the chain no longer holds is expired, with no time and no "unknown"', () => {
      expect(draftDeadlineLine(null, NOW)).toEqual({
        expired: true,
        text: 'The chain no longer accepts its settlement proof, so it cannot be submitted. To make this transfer, start a new draft.',
      });
    });
  });
});
