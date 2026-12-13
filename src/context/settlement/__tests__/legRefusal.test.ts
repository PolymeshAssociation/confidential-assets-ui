import { describe, expect, it } from 'vitest';
import { legRefusalNotice } from '../legRefusal';

const FALLBACK = 'the error message';

describe('legRefusalNotice', () => {
  it('maps each refusal of the table to its message and effect', () => {
    const rows: [
      Parameters<typeof legRefusalNotice>[0],
      string,
      RegExp,
      string,
    ][] = [
      [
        'instantReceiverAffirmation',
        'NotLastPendingAffirmation',
        /^Not settled\. This was no longer the last affirmation/,
        'refresh',
      ],
      [
        'instantSenderAffirmation',
        'InvalidAffirmationStatusTransition',
        /has already affirmed this leg\. The affirmation the transfer is waiting for is someone else's\.$/,
        'refresh',
      ],
      [
        'receiverRevertAffirmation',
        'InvalidAffirmationStatusTransition',
        /^There is no affirmation to take back/,
        'refresh',
      ],
      [
        'senderRevertAffirmation',
        'InvalidAffirmationStatusTransition',
        /^There is no affirmation to take back/,
        'refresh',
      ],
      [
        'receiverRevertAffirmation',
        'SettlementAlreadyExecuted',
        /^Too late to reject: .* claim the amount instead\.$/,
        'refresh',
      ],
      [
        'senderRevertAffirmation',
        'SettlementAlreadyExecuted',
        /^Too late to cancel: .* update your counter instead\.$/,
        'refresh',
      ],
      [
        'receiverRevertAffirmation',
        'AlreadyFinalized',
        /already reverted, or it was affirmed with "Affirm and settle now"\.$/,
        'refresh',
      ],
      [
        'senderRevertAffirmation',
        'AlreadyFinalized',
        /already reverted, or it was affirmed with "Affirm and settle now"\.$/,
        'refresh',
      ],
      [
        'instantReceiverAffirmation',
        'AlreadyFinalized',
        /^This leg is already finished for this account\.$/,
        'refresh',
      ],
      [
        'receiverAffirmation',
        'NullifierAlreadyUsed',
        /already spent by another transaction.*checked against the chain\.$/,
        'resync',
      ],
      [
        'instantSenderAffirmation',
        'CurveTreeRootNotFound',
        /tree root expired.*Build a fresh proof to try again\.$/,
        'rebuild',
      ],
      [
        'receiverClaim',
        'SettlementNotFound',
        /^This transfer is no longer on chain\./,
        'refresh',
      ],
      [
        'senderCounterUpdate',
        'LegNotFound',
        /^This transfer is no longer on chain\./,
        'refresh',
      ],
    ];
    for (const [kind, name, message, effect] of rows) {
      const notice = legRefusalNotice(kind, name, FALLBACK);
      expect(notice.message, `${kind} ${name}`).toMatch(message);
      expect(notice.effect, `${kind} ${name}`).toBe(effect);
    }
  });

  it("falls back to chainErrorMessage, then to the error's message, with effect none", () => {
    expect(
      legRefusalNotice('senderAffirmation', 'InvalidProof', FALLBACK),
    ).toEqual({
      message: 'The chain rejected the proof as invalid.',
      effect: 'none',
    });
    // A name with copy for other actions only falls back to the generic copy.
    expect(
      legRefusalNotice('receiverClaim', 'SettlementAlreadyExecuted', FALLBACK),
    ).toEqual({
      message: 'This settlement has already been executed.',
      effect: 'none',
    });
    expect(legRefusalNotice('receiverClaim', 'SomethingNew', FALLBACK)).toEqual(
      { message: FALLBACK, effect: 'none' },
    );
  });

  it('accepts the name with or without the pallet prefix', () => {
    expect(
      legRefusalNotice(
        'instantReceiverAffirmation',
        'ConfidentialAssets.NotLastPendingAffirmation',
        FALLBACK,
      ),
    ).toEqual(
      legRefusalNotice(
        'instantReceiverAffirmation',
        'NotLastPendingAffirmation',
        FALLBACK,
      ),
    );
  });
});
