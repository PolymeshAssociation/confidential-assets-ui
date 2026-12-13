import { describe, expect, it } from 'vitest';
import {
  INSTANT_RECEIVER_COPY,
  INSTANT_REFUSAL_NOTE,
  INSTANT_SENDER_COPY,
  NOT_AFFIRMING_COPY,
  RECEIVER_REJECT_COPY,
  RECEIVER_RELEASE_COPY,
  SENDER_CANCEL_COPY,
} from '../legActionCopy';

// Pinned word for word: the copy moved out of the transfer details unchanged, and a change to
// it is a wording change for the user to approve.
describe('legActionCopy', () => {
  it('keeps the instant-settle copy', () => {
    expect(INSTANT_REFUSAL_NOTE).toBe(
      'If the transfer changes before your transaction is included, the chain refuses it: your balance stays as it was and the fee is still paid.',
    );
    expect(INSTANT_RECEIVER_COPY).toBe(
      'Yours is the last affirmation this transfer is waiting for. "Affirm and settle now" executes it in the same transaction and adds the amount to your balance at once, with no claim step. The parties who affirmed earlier still finish their side. If the transfer changes before your transaction is included, the chain refuses it: your balance stays as it was and the fee is still paid.',
    );
    expect(INSTANT_SENDER_COPY).toBe(
      'Yours is the last affirmation this transfer is waiting for. "Affirm and settle now" executes it in the same transaction. The amount leaves your balance at once, with no counter update afterwards. The parties who affirmed earlier still finish their side. If the transfer changes before your transaction is included, the chain refuses it: your balance stays as it was and the fee is still paid.',
    );
  });

  it('keeps the reject, cancel, release and not-affirming copy', () => {
    expect(RECEIVER_REJECT_COPY).toBe(
      "You affirmed this leg. You can still refuse the transfer: rejecting takes back your affirmation and rejects the whole transfer, every leg, for every party. It can't be undone. A sender who already affirmed then reverts to unlock the amount.",
    );
    expect(SENDER_CANCEL_COPY).toBe(
      "You affirmed this leg, so its amount is locked. You can still cancel: this returns the amount to your balance and rejects the whole transfer, every leg, for every party. It can't be undone.",
    );
    expect(RECEIVER_RELEASE_COPY).toBe(
      "This transfer was rejected. Releasing your affirmation lowers your pending-transaction counter; your balance doesn't change.",
    );
    expect(NOT_AFFIRMING_COPY).toBe(
      "Don't want this transfer? Don't affirm it: it can't execute without you.",
    );
  });
});
