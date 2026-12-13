/**
 * The words of the auditor and mediator console. Pure and tested: every privacy and visibility
 * sentence of the console lives here and nowhere else.
 *
 * Sources: the library (`tryDecryptAsMediatorOrAuditor`, `mediatorAffirmationProof`); the chain
 * tests (`oversight.chain.test.ts`: an auditor and a mediator find their legs from both sources,
 * a mediator sees both parties' keys, a settlement can name an amount above its asset's supply;
 * `chainRecord.chain.test.ts`: the chain accepts a mediator affirmation from a non-party);
 * the leg-size sentence of `chainSeesCopy.ts` and the finalized-leg lookup of the Transfers
 * page (`IndexerFinalizedLegs`), reused. DRAFT: the wording is awaiting
 * approval.
 */

import { LEG_SIZE_SENTENCE } from '@/components/chain/chainSeesCopy';
import {
  PARTIES_LOOKUP,
  PARTIES_LOOKUP_NOTE,
} from '@/components/settlement/partyLookupCopy';
import { formatCount, pluralWord } from '@/utils/formatText';

export const OVERSIGHT_COPY = {
  intro:
    "An asset's issuer names its auditors and mediators. Every transfer leg of that asset is also encrypted for their keys. This page lists the legs your selected key can read.",
  roles:
    'An auditor only reads. A mediator reads, and must accept each leg before the transfer can execute; a rejection rejects the whole transfer.',
  rolesPublic:
    'Which keys audit or mediate an asset is public: anyone can read it from the chain.',
  rotation:
    'A key added to an asset later can’t read transfers created before that. A key removed from an asset can still read the transfers created while it was named.',
  /** The roles card's empty state. */
  noRoles:
    'No asset names this key now. It can still read older transfers of assets that named it.',
  scanIndexer:
    'The indexer is asked for every open leg, as encrypted bytes. Your key tests each one in this browser. The indexer is not told which legs it can read.',
  confirm:
    "Each leg your key can read is then read again from the node by its ID, to show it from the chain's own copy. Whoever runs the node can see which legs were asked for.",
  memory:
    'Your key and the decrypted amounts stay in this browser. They are kept in memory only and go when you lock the account.',
  stored:
    'This device remembers which open legs matched and how far the scan got. It does not store amounts, asset IDs or parties.',
  limitSearch:
    'Reading an amount is a search, and it takes longer the larger the amount can be. The limit is the largest amount searched for.',
  limitSlow:
    'Anyone can create a transfer leg, so the limit also keeps a leg built to be slow from holding up the scan.',
  overLimit: 'Your key can read this leg, but its amount is over the limit.',
  /** The button. */
  readWithoutLimit: 'Read without a limit',
  sourceIndexer: 'Source: indexer',
  sourceChainOnly: 'Source: chain only',
  publicHeading: 'What the chain holds',
  keyHeading: 'With your key',
  /** `LEG_SIZE_SENTENCE` of `chainSeesCopy.ts`, reused. */
  legSize: LEG_SIZE_SENTENCE,
  /**
   * Said without "even when the leg hides one party from the other": this app builds no leg
   * that hides a party, so no test pins that clause.
   */
  parties: 'An auditor or mediator sees both parties’ keys.',
  /** The per-leg lookup of the parties' accounts (only on a click). */
  partiesLookup: PARTIES_LOOKUP,
  /** Beside it. */
  partiesLookupNote: PARTIES_LOOKUP_NOTE,
  decisionsHeading: 'Waiting for your decision',
  decisionProof:
    'Your decision is a zero-knowledge proof for exactly this asset and amount. If the leg on chain held anything else, the proof could not be built and nothing would be sent.',
  decisionPublic:
    'Public: which leg, your position in its mediator list, whether you accepted or rejected, and the account that signs. The amount and the asset ID are not in the transaction.',
  decisionSigner:
    "The signing account is public and need not be the mediator's: the chain accepts the proof from any account.",
  rejectConfirm:
    'Reject this transfer? A rejection rejects every leg of it. The parties that affirmed then take their affirmations back.',
  /** The button. */
  rejectYes: 'Yes, reject',
  accepted:
    'Accepted. The transfer executes once every other party has affirmed.',
  rejected: 'Rejected. The transfer can no longer execute.',
  finished:
    "Finished transfers are no longer on the chain. Their legs are read from the indexer's copy and can't be checked against the chain.",
  finishedScan: 'This asks the indexer for every finished leg, not for yours.',
  /** Chain-only mode: what it leaves out. */
  chainOnlyLimits:
    'Without an indexer the list shows no dates and no finished transfers. A finished transfer can still be opened by its ID in the transfer details.',
  /** A stored leg after a reload, before unlock. */
  locked: 'Locked: unlock to read.',
  /** A leg whose chain bytes differ from the indexer's. */
  chainCopyDiffers:
    "The indexer's copy of this leg differs from the chain's. This row shows the chain's copy.",
} as const;

/** Scan (chain only). */
export function scanChainOnly(max: number): string {
  return `No indexer is available, so every open leg is read from the node, up to ${formatCount(max)}. All of them are asked for, so this first read does not tell the node which legs your key can read.`;
}

/** Scan (chain only, incomplete). */
export function scanChainIncomplete(max: number): string {
  const n = formatCount(max);
  return `The chain holds more than ${n} open legs. This list covers the first ${n}.`;
}

/** The limit modes. */
export const LIMIT_MODES = {
  supply: 'Largest total supply of the assets that name this key (recommended)',
  custom: 'A number I enter (smallest unit)',
  none: 'No limit (a scan can take much longer)',
} as const;

/** `IndexerFinalizedLegs`, for a leg the key can't read. */
export function cantReadLeg(legId: number): string {
  return `Leg ${legId}: this key can't read this leg.`;
}

/** The empty result. */
export function noneReadable(n: number): string {
  return `Your key can read none of the ${formatCount(n)} open legs.`;
}

/** The scan result line. */
/** A running scan: "1,200 of 3,000 legs tested, 4 readable". */
export function scanProgress(p: {
  scanned: number;
  total?: number;
  found: number;
}): string {
  const of = p.total !== undefined ? ` of ${formatCount(p.total)}` : '';
  return `${formatCount(p.scanned)}${of} legs tested, ${p.found} readable`;
}

/** Legs a scan could not read. */
export function couldNotRead(n: number): string {
  return `${n} could not be read.`;
}

export function scanResult(scanned: number, matched: number): string {
  return `Scanned ${formatCount(scanned)} legs: your key can read ${formatCount(matched)}.`;
}

/**
 * The result line of a scan that went on from the last one: only the legs added since were
 * tested, and the open legs the key reads include those found before.
 */
export function resumedScanResult(scanned: number, matched: number): string {
  const n = (x: number) => formatCount(x);
  return `Tested ${n(scanned)} ${pluralWord(scanned, 'leg')} added since the last scan. Your key can read ${n(matched)} open ${pluralWord(matched, 'leg')}.`;
}

/** The role badge of a row. */
export function roleLabel(
  role: 'auditor' | 'mediator',
  roleIndex?: number,
): string {
  if (role === 'mediator') {
    return roleIndex !== undefined ? `Mediator ${roleIndex + 1}` : 'Mediator';
  }
  return 'Auditor';
}
