/**
 * The copy of instant settlement drafts (proofs from other people). Pure, so it is unit tested.
 *
 * Privacy and visibility sentences are drafts until the user approves them. Settlements are private; the signer and fee payer are public.
 */

import type { AffirmRole } from '@/types/roles';
import { formatDateTime } from '@/utils/formatDate';
import { plural } from '@/utils/formatText';

// Offer and creation
export const DRAFT_CARD_TITLE = 'Settle with proofs from other parties';
export const DRAFT_CARD =
  'Settle in one transaction with proofs from the other parties. You build the transfer, each party adds its proof from its own browser, and one account submits everything.';
export const SUBMITTER_FIELD_LABEL = 'Account that will submit';
export const SUBMITTER_FIELD =
  'Account that will submit. Every proof is built for this account. The chain refuses the transaction (InvalidProof) if any other account submits it.';
export const DRAFT_CREATED =
  'Draft created. Nothing is on chain yet. Send the draft to each sender, receiver and mediator.';
export const SHARE_DRAFT_INSTEAD =
  'The other keys are elsewhere? Share a draft instead.';

// What a file holds
export const DRAFT_HOLDS =
  'This draft holds what the chain will publish when the transfer is submitted: the settlement proof with its encrypted legs, the memo, and the account that will submit. It holds no amount, no asset, no party and no key.';
export const EACH_KEY_READS =
  'Each party’s key reads its own legs. Nobody else who sees this file can read them.';
export const MEMO_PUBLIC =
  'The memo is not encrypted. Anyone with the file, and later anyone on the chain, can read it.';
export const SHARE_DRAFT =
  'Send this file by any channel. Whoever sees it learns that a transfer is being prepared, its memo, how many legs it has, and who will submit it.';

// A party's part
export const MY_PART_INTRO =
  'Check what this draft asks of your key. Your key decrypts your legs in this browser.';

/** Item 9. */
export function roleLine(
  legId: number,
  role: AffirmRole,
  amount: string,
  symbol: string,
): string {
  const value = symbol ? `${amount} ${symbol}` : amount;
  if (role === 'mediator') {
    return `Leg ID ${legId}: you are a mediator of a transfer of ${value}.`;
  }
  return `Leg ID ${legId}: you ${role === 'sender' ? 'send' : 'receive'} ${value}.`;
}

/** Item 10. */
export function beforeBuilding(submitter: string): string {
  return `Building your proof agrees to exactly this leg, in this transfer, submitted by ${submitter}. If the legs or the submitter are changed, your proof no longer fits and the chain refuses it (InvalidProof).`;
}

export function buildButton(submitter: string): string {
  return `Build my proofs for ${submitter}`;
}

/** Under a decrypted leg's mediators: they come from the asset, not from the leg. */
export const ASSET_MEDIATORS_NOW =
  'The asset’s mediators as the chain holds them now. The leg names the mediators the asset had when the draft was created, so the two differ only if the asset’s mediators changed since.';
export const MEDIATORS_READ_FAILED = 'The asset’s mediators could not be read.';
/** A mediator account with no encryption key of its own on chain. */
export const MEDIATOR_SHARED_KEY =
  'No encryption key of its own: it decrypts with a key shared with it.';
export const MEDIATOR_ACCEPTS =
  'A mediator accepts by sending its proof. To refuse, send nothing: without your proof the transfer cannot be submitted.';
export const NO_ROLE =
  'This key is not a sender, receiver or mediator of any leg in this draft.';
export const PROOFS_READY =
  'Your proofs are ready. Send this file back to whoever sent you the draft. It holds proofs only: no key, no balance, no amount.';
export const NULLIFIER_NOTE =
  'A sender’s or receiver’s proof includes the nullifier of your current state for this asset. Whoever receives the proof can recognise your next update of that state on the chain, whether or not this transfer is submitted.';
export const NO_FOLLOW_UP =
  'When the transfer is submitted, your balance changes in that transaction. No claim or counter update follows.';
/** After a submit from this browser. */
export const SETTLED_NOTHING_MORE =
  'Nothing more to do. Every balance changed in this transaction: no claim or counter update follows.';
/** A stored answer of this key, not among the proofs collected here: the file to send again. */
export const ALREADY_ANSWERED =
  'This key already built its proofs for this draft. To send them again, copy or download them.';
/** This key's proofs are among the proofs collected here (built now, or before). */
export const PROOFS_IN_DRAFT =
  'This key’s proofs for this draft are built and added. They are listed under “Proofs received”.';
/** After this key answered: its legs can still be decrypted and shown. */
export const MY_LEGS_AGAIN =
  'To see the asset, amount and parties of your legs, check your part. Your key decrypts them in this browser.';
/** A stored answer whose proofs were withdrawn (`answerLiveness` says withdrawn). */
export const ANSWER_WITHDRAWN =
  'You withdrew the proofs this key built for this draft, so they are not offered again. To take part, check your part and build new ones.';
/** A stored answer whose states moved on: updated, expired, or spent by something else. */
export const ANSWER_OUT_OF_DATE =
  'The proofs this key built for this draft no longer match its saved state: the balance was updated since, or the proofs expired. The chain would refuse them. To take part, check your part and build new ones.';
export const STEP_CHECKING_ANSWER =
  'Checking your earlier proofs against the chain…';
export const NOT_ANSWERABLE =
  'This transfer cannot settle in one transaction: your key appears twice for the same asset. Ask for an ordinary transfer and affirm each leg.';

// Handed-over state
/** Item 18. */
export function handedOverRow(
  submitter: string,
  ref: string,
  time: string | null,
): string {
  return `Proof handed over. A proof spending this balance was given to ${submitter} for transfer ${ref}. The balance is kept as it is until the chain shows the transfer, or the proof expires${time === null ? '' : ` (about ${time})`}.`;
}

/** Item 19. */
export function withdrawConfirm(submitter: string): string {
  return `Withdraw your proof? This browser frees the balance for other transfers. It cannot take the proof back: ${submitter} can still submit it until it expires. If that happens, this state is brought up to date.`;
}

export const WITHDRAWN =
  'Withdrawn. To make sure the transfer can no longer settle, make any other update of this balance: the chain then refuses the old proof.';

/** Item 21. */
export function settledLine(ref: string): string {
  return `Transfer ${ref} settled. Your balance is up to date.`;
}

/** Item 22. */
export function recoveryHandedOver(submitter: string): string {
  return `This device holds a proof for this asset that was handed to ${submitter} and has not been submitted. Recovering replaces the saved state. If the proof is submitted later, recover again.`;
}

/** Item 23. */
export function expiredLine(submitter: string): string {
  return `The proof handed to ${submitter} expired without being submitted. The balance is free again.`;
}

export const DELETE_DRAFT_CONFIRM =
  'Delete this draft from this browser? A proof you built for it stays handed over until it settles, expires or you withdraw it.';

// Collecting and submitting
export const PROOFS_RECEIVED =
  'Proofs received. They can be added in any order.';
export const CANNOT_VERIFY =
  'This browser cannot verify a proof. If one of them is wrong, or was built for another submitter, the chain refuses the whole transaction (InvalidProof) and the fee is paid. The refusal does not say which proof.';
export const THIRD_PARTY_SUBMITTER =
  'The submitter needs no key of this transfer. It signs, pays the fee and is public as the signer. It cannot read the legs.';

/** Item 28. */
export function selectSubmitter(submitter: string): string {
  return `Select ${submitter} in your wallet to submit. These proofs were built for it and no other account can submit them.`;
}

/** Item 28, the coordinator's variant with the bundle. */
export function selectOrGiveBundle(submitter: string): string {
  return `Select ${submitter} in your wallet to submit, or give it the bundle.`;
}

/** Item 29, first sentence. */
export function partyStateSpent(legId: number, role: string): string {
  return `The party of leg ID ${legId} (${role}) has already updated that balance. Ask them for a new proof.`;
}
export const DRAFT_TOO_OLD =
  'This draft’s proof is too old to submit (older than 24 hours). Create it again.';
export const ALREADY_ON_CHAIN = 'This transfer is already on chain.';

/** Item 31. */
export function incomplete(missing: string[]): string {
  return `Not complete yet. Missing: ${missing.join(', ')}.`;
}

export const STORAGE_FULL =
  "This browser's storage is full. Download the file to keep it.";

/** Item 33. */
export function otherSubmitter(address: string): string {
  return `These proofs were built for another submitter (${address}). They cannot be used in this draft.`;
}
export const OTHER_NETWORK = 'This file is for another network.';

/** No draft here matches a proofs file. */
export const NO_MATCHING_DRAFT =
  'No draft in this browser matches these proofs. Open the draft first.';

/** "3 of 5 proofs" (the total only when the mediator counts are known). */
export function progressText(have: number, total: number | null): string {
  return total === null ? plural(have, 'proof') : `${have} of ${total} proofs`;
}

/** The local date and time of a chain time in ms ("Dec 13, 2026, 08:14 PM"); null if unknown. */
export function aboutTime(ms: string | number | bigint | null): string | null {
  if (ms === null) return null;
  return formatDateTime(Number(ms));
}

/** The title of an expired draft's alert, at the top of the dialog. */
export const DRAFT_EXPIRED_TITLE = 'This draft has expired';

/**
 * The draft's deadline: under its summary while open, in an alert at the top once expired. `expiresAtMs` is null when the chain no longer
 * holds the root its settlement proof was built on: the draft has expired, at a time this
 * browser cannot tell.
 */
export function draftDeadlineLine(
  expiresAtMs: string | null,
  now = Date.now(),
): { expired: boolean; text: string } {
  const time = aboutTime(expiresAtMs);
  if (time !== null && Number(expiresAtMs) > now) {
    return { expired: false, text: `Can be submitted until about ${time}.` };
  }
  return {
    expired: true,
    text: `${time === null ? '' : `It expired at about ${time}. `}The chain no longer accepts its settlement proof, so it cannot be submitted. To make this transfer, start a new draft.`,
  };
}

/** Processing lines. */
export const STEP_READING = 'Reading the draft…';
export function stepProof(legId: number, role: AffirmRole): string {
  return `Proof for leg ID ${legId} as ${role}…`;
}
export function stepSettlementProof(submitter: string): string {
  return `Building the settlement proof for ${submitter}…`;
}
export const STEP_SUBMIT_CHECKING = 'Checking the proofs against the chain…';
export function stepBundling(k: number): string {
  return `Bundling ${k} proofs…`;
}
export function stepSigning(submitter: string): string {
  return `Sign in your wallet as ${submitter}. Waiting for the block to be finalized…`;
}

/** The reason text of a refused proof entry (`AddProofResult`). */
export function addProofReason(
  reason:
    | 'otherSettlement'
    | 'noSuchLeg'
    | 'slotTaken'
    | 'duplicate'
    | 'tooManyMediators'
    | 'unreadable',
): string {
  switch (reason) {
    case 'otherSettlement':
      return 'This proof is for another transfer.';
    case 'noSuchLeg':
      return 'This proof names a leg the draft does not have.';
    case 'slotTaken':
      return 'This leg already has a proof for that role. Remove it first to replace it.';
    case 'duplicate':
      return 'Already added.';
    case 'tooManyMediators':
      return 'This leg already has every mediator proof it needs.';
    case 'unreadable':
      return 'This proof cannot be read.';
  }
}
