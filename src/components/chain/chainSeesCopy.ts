/**
 * The words of the "What the chain sees" panel: what each confidential call leaves out of the
 * public record, and what an observer can still work out. Pure and tested; every privacy
 * sentence of the panel lives here and nowhere else.
 *
 * Sources: the call's argument and events (polymesh-types 7.9.0), the v8.2.1 pallet (the leg
 * and mediator calls check only that the origin is signed), and the chain tests in
 * `chainRecord.chain.test.ts` (a non-party's signature is accepted; a leg's encrypted size
 * depends on the asset's auditor and mediator keys). DRAFT: the wording is awaiting approval.
 */

import type { ChainCall } from '@/services/confidential/chainRecord';
import { LEG_PROOF_CALLS } from '@/services/confidential/chainRecord';

export type LegSide = 'sender' | 'receiver';

/** The side of a leg a call acts for, or null when it is not a one-side leg proof. */
export function sideOf(call: ChainCall): LegSide | null {
  switch (call) {
    case 'senderAffirmation':
    case 'senderUpdateCounter':
    case 'senderRevertAffirmation':
    case 'instantSenderAffirmation':
      return 'sender';
    case 'receiverAffirmation':
    case 'receiverClaim':
    case 'receiverRevertAffirmation':
    case 'instantReceiverAffirmation':
      return 'receiver';
    default:
      return null;
  }
}

/** The leg view's sentences about the leg itself. */
export const LEG_STORED =
  'The leg is stored encrypted. Its amount, its asset ID and its sender and receiver keys are not in the public data.';
export const LEG_PUBLIC =
  "Public: that this leg exists, its size in bytes, how many mediators it has, each party's affirmation status, the transfer's memo, and every transaction made on it.";

/**
 * What the signer of a party's proof reveals. The chain accepts a leg proof from any signed
 * account (probe P1), so the signer need not be the party.
 */
export function signerSentence(side: LegSide | null): string {
  const who = side ? `the ${side} of this leg` : 'a party of this leg';
  return (
    'The proof does not name its account, and the chain does not require the signer to own it. ' +
    'The account that signs and pays the fee is public, and so is its identity. ' +
    'It need not be a party: a relayer or a fresh account can submit the proof instead. ' +
    `When you sign with an account of your own identity, as this app does, an observer can reasonably assume ${who} is one of that identity's confidential accounts.`
  );
}

/** Shown under leg-proof and mediator records only. */
export const RELAYER_NOTE =
  'The chain has a relayer path that hides who submitted a proof. This app does not use it: the library it is built on has no builder for it yet.';

/** Calls whose records carry the relayer note. */
export function showsRelayerNote(call: ChainCall): boolean {
  return LEG_PROOF_CALLS.has(call) || call === 'mediatorAffirmation';
}

const LEG_PROOF_HIDDEN = (rootBlock: number | null): string[] => [
  'The amount.',
  'The asset ID.',
  'Which confidential account this is.',
  rootBlock === null
    ? 'Which earlier state it spends: the proof shows only that it is one of the leaves in the account tree.'
    : `Which earlier state it spends: the proof shows only that it is one of the leaves in the account tree at block #${rootBlock}.`,
  'The balance before and after.',
];

const LEG_PROOF_INFERABLE = (side: LegSide | null): string[] => [
  'Who signed and paid the fee: the account, and its identity.',
  'Which leg, and which side of it.',
  'When, and against which tree root the proof was built.',
  signerSentence(side),
  "If the signer is a party, the asset can often be narrowed down: to the assets its identity's accounts are registered for, with as many mediators as this leg.",
];

const SETTLEMENT_HIDDEN = ["Each leg's amount, asset ID, sender and receiver."];

/** Also the console's row note (`oversightCopy.ts`). */
export const LEG_SIZE_SENTENCE =
  "A leg's size depends on how many auditor and mediator keys its asset has, so the size can narrow down which assets the leg may be of.";

/** What the transaction does not contain. `rootBlock` fills the leg-proof sentence. */
export function hidden(
  call: ChainCall,
  rootBlock: number | null = null,
): string[] {
  if (LEG_PROOF_CALLS.has(call)) return LEG_PROOF_HIDDEN(rootBlock);
  switch (call) {
    case 'mintAsset':
      return ["The account's balance after the mint."];
    case 'registerAccountAssets':
      return ['Nothing about a balance.'];
    case 'registerAccounts':
      return ['The private keys.'];
    case 'createAsset':
    case 'updateAssetKeys':
    case 'setAssetFrozen':
      return [
        "Nothing: the asset's details, its auditor and mediator keys and its freeze state are public.",
      ];
    case 'createSettlement':
      return SETTLEMENT_HIDDEN;
    case 'mediatorAffirmation':
      return [
        'The amount and the asset ID.',
        "The mediator's account key: the transaction carries only its position in the leg's mediator list.",
      ];
    case 'executeInstantSettlement':
      return [...SETTLEMENT_HIDDEN, ...LEG_PROOF_HIDDEN(rootBlock)];
    default:
      return [];
  }
}

/** What an observer can still work out from the public record. */
export function inferable(call: ChainCall): string[] {
  if (LEG_PROOF_CALLS.has(call)) return LEG_PROOF_INFERABLE(sideOf(call));
  switch (call) {
    case 'mintAsset':
      return [
        'Minting is public: the issuer’s account, the asset, the amount and the new total supply.',
      ];
    case 'registerAccountAssets':
      return [
        "That this account, of the signer's identity, is registered for this asset. Registrations are public.",
      ];
    case 'registerAccounts':
      return [
        'That this identity owns this confidential account and its encryption key.',
      ];
    case 'createAsset':
    case 'updateAssetKeys':
    case 'setAssetFrozen':
      return [
        "Which identity owns the asset, and its auditors' and mediators' keys.",
      ];
    case 'createSettlement':
      return [
        "Who created the transfer (the signer), the memo, the number of legs, each leg's size and mediator count.",
        'The creator need not be a party.',
        LEG_SIZE_SENTENCE,
      ];
    case 'mediatorAffirmation':
      return [
        'Who signed, which leg, and whether the mediator accepted or rejected.',
        'The signer need not be the mediator: the chain accepts the proof from any account.',
        "Each asset's mediators are public, so if the signer is the mediator's identity, the leg's asset can often be narrowed down to the assets that identity mediates.",
      ];
    case 'executeInstantSettlement':
      return [
        'One account signed for every party. The proofs were built for that signer, so no other account can submit them.',
        'The signer need not be a party.',
        "Who signed and paid the fee, the memo, the number of legs, each leg's size, and which leg and side each update is for.",
        LEG_SIZE_SENTENCE,
      ];
    default:
      return [];
  }
}

/** "What the chain will record", shown before an asset administration call is submitted. */
export function willRecord(call: 'setAssetFrozen' | 'updateAssetKeys'): string {
  return call === 'setAssetFrozen'
    ? 'Public: the asset ID and who froze it.'
    : 'Public: the complete new list of auditor and mediator keys.';
}

/** The match between the proof's values and the chain's event. */
export const MATCH_TEXT = {
  true: "The chain's AccountStateUpdated event carries the same nullifier and commitment as the proof. This is what the app checked before saving your new state.",
  false:
    'The event does not match the proof. The app did not commit this state.',
  null: 'Not matched to an event yet.',
} as const;
