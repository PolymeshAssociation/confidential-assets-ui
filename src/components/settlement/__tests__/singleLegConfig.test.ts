import { describe, expect, it } from 'vitest';
import { SINGLE_LEG, legParties, registrationNotice } from '../singleLegConfig';

/** Every per-side text of the Send and Receive dialogs as they were before the merge. */
const BEFORE = {
  send: [
    'Send assets',
    'Configure send',
    'Set up the outbound transfer',
    'None of your registered assets can be sent now: their saved state is pending a transaction outcome, unsupported or missing. See the Asset Management page.',
    'Asset to send',
    'Select asset to send',
    "3 registered asset(s) hidden: their saved state can't be spent now",
    'Amount to send',
    'Enter amount to send',
    'Receiver account public key',
    "The receiver's account public key (64 hex chars)",
    'Receiver account is not registered on-chain',
    'Failed to validate receiver account',
    'Receiver is not registered for this asset. They will need to register before they can receive the transfer.',
    // Added after the merge: a failed read is not "not registered".
    'Could not check whether the receiver is registered for this asset. Check the connection to the node, then try again.',
    'Sending assets...',
    'Assets sent',
    'Transfer instruction created!',
    '1. Share the transfer ID with the receiver',
    '2. All parties can affirm in any order',
    '3. Once all parties have affirmed, the receiver can claim the assets',
    'No sender key selected',
  ],
  receive: [
    'Receive assets',
    'Configure receive',
    'Set up the inbound transfer',
    'None of your registered assets can be used now: their saved state is pending a transaction outcome, unsupported or missing. See the Asset Management page.',
    'Asset to receive',
    'Select asset to receive',
    'Only assets you are registered for, with a usable saved state, are shown (3 hidden)',
    'Only assets that you are registered for will be shown',
    'Amount to receive',
    'Enter amount to receive',
    'Sender account public key',
    "The sender's account public key (64 hex chars)",
    'Sender account is not registered on-chain',
    'Failed to validate sender account',
    'Sender is not registered for this asset so does not currently have a balance to send',
    'Could not check whether the sender is registered for this asset. Check the connection to the node, then try again.',
    'You are creating a transfer request as the receiver. The sender will need to affirm and send the assets to you.',
    'Request assets',
    'Creating request...',
    'Request created',
    'Transfer request created!',
    '1. Share the transfer ID with the sender',
    '2. All parties can affirm in any order',
    '3. Once all parties have affirmed, you can claim the assets',
    'No receiver key selected',
  ],
} as const;

/** Every text a side's config gives, with 3 and 0 hidden assets. */
function textsOf(side: keyof typeof SINGLE_LEG): string[] {
  const c = SINGLE_LEG[side];
  return [
    c.title,
    c.setupLabel,
    c.setupDescription,
    c.noUsableAssets,
    c.assetLabel,
    c.assetPlaceholder,
    c.assetDescription(3),
    c.assetDescription(0),
    c.amountLabel,
    c.amountPlaceholder,
    c.keyLabel,
    c.keyDescription,
    c.keyMessages.notRegistered,
    c.keyMessages.failed,
    c.notRegistered,
    c.registrationFailed,
    c.note,
    c.submitLabel,
    c.processingDescription,
    c.doneDescription,
    c.createdTitle,
    ...c.nextSteps,
    c.noKeyError,
  ].filter((t): t is string => t !== undefined);
}

describe('SINGLE_LEG', () => {
  it.each(['send', 'receive'] as const)(
    'has every text of the %s dialog, and no other',
    (side) => {
      expect(new Set(textsOf(side))).toEqual(new Set(BEFORE[side]));
    },
  );

  it('Send shows the balance and checks the amount against it; Receive does neither', () => {
    expect(SINGLE_LEG.send).toMatchObject({
      showBalance: true,
      checkBalance: true,
      selectedParty: 'sender',
    });
    expect(SINGLE_LEG.receive).toMatchObject({
      showBalance: false,
      checkBalance: false,
      selectedParty: 'receiver',
    });
  });

  it('Send has no helper text on the asset picker with nothing hidden', () => {
    expect(SINGLE_LEG.send.assetDescription(0)).toBeUndefined();
  });
});

describe('legParties', () => {
  it('puts the selected key on its side', () => {
    expect(legParties(SINGLE_LEG.send, 'me', 'them')).toEqual({
      sender: 'me',
      receiver: 'them',
    });
    expect(legParties(SINGLE_LEG.receive, 'me', 'them')).toEqual({
      sender: 'them',
      receiver: 'me',
    });
  });
});

describe('registrationNotice', () => {
  it.each(['send', 'receive'] as const)(
    '%s: a failed read says so, with a retry; it never says "not registered"',
    (side) => {
      const c = SINGLE_LEG[side];
      expect(registrationNotice(c, 'failed')).toEqual({
        text: c.registrationFailed,
        retry: true,
      });
      expect(registrationNotice(c, 'not-registered')).toEqual({
        text: c.notRegistered,
        retry: false,
      });
    },
  );

  it.each(['idle', 'checking', 'registered'] as const)(
    'shows nothing while %s',
    (status) => {
      expect(registrationNotice(SINGLE_LEG.send, status)).toBeNull();
    },
  );
});
