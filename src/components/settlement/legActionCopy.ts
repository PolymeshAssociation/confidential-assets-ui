/**
 * The copy under the leg actions of the transfer details: what an instant settle, a reject, a
 * cancel or a release does, and how to refuse a transfer without affirming it.
 */

/** Appended to both instant-settle copies. */
export const INSTANT_REFUSAL_NOTE =
  'If the transfer changes before your transaction is included, the chain refuses it: your balance stays as it was and the fee is still paid.';

/** Under the receiver's "Affirm and settle now". */
export const INSTANT_RECEIVER_COPY = `Yours is the last affirmation this transfer is waiting for. "Affirm and settle now" executes it in the same transaction and adds the amount to your balance at once, with no claim step. The parties who affirmed earlier still finish their side. ${INSTANT_REFUSAL_NOTE}`;

/** Under the sender's "Affirm and settle now". */
export const INSTANT_SENDER_COPY = `Yours is the last affirmation this transfer is waiting for. "Affirm and settle now" executes it in the same transaction. The amount leaves your balance at once, with no counter update afterwards. The parties who affirmed earlier still finish their side. ${INSTANT_REFUSAL_NOTE}`;

/** Under the receiver's "Reject transfer". */
export const RECEIVER_REJECT_COPY =
  "You affirmed this leg. You can still refuse the transfer: rejecting takes back your affirmation and rejects the whole transfer, every leg, for every party. It can't be undone. A sender who already affirmed then reverts to unlock the amount.";

/** Under the sender's "Cancel transfer". */
export const SENDER_CANCEL_COPY =
  "You affirmed this leg, so its amount is locked. You can still cancel: this returns the amount to your balance and rejects the whole transfer, every leg, for every party. It can't be undone.";

/** Under the receiver's "Release affirmation". */
export const RECEIVER_RELEASE_COPY =
  "This transfer was rejected. Releasing your affirmation lowers your pending-transaction counter; your balance doesn't change.";

/** Under the affirm buttons of a sender or receiver. */
export const NOT_AFFIRMING_COPY =
  "Don't want this transfer? Don't affirm it: it can't execute without you.";
