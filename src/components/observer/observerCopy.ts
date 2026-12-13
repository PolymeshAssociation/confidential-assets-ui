/**
 * The words of the observer view: what anyone can read without a key, and what a key adds.
 * Pure and tested. Every privacy sentence of the observer view lives here and nowhere else.
 *
 * Sources: the chain's public storage and events (polymesh-types 7.9.0); the chain tests
 * (`chainRecord.chain.test.ts`: a non-party's signature is accepted; `observer.chain.test.ts`);
 * the chain record panel's wording (`chainSeesCopy.ts`) and the indexer wording (`indexerCopy.ts`), reused
 * where they say the same thing. DRAFT: the wording is awaiting approval.
 */

import { BOUNDARY, lagNote } from '@/components/indexer/indexerCopy';
import type { IndexerStatusView } from '@/context/indexer/IndexerContext';

export const OBSERVER_COPY = {
  /** The lead. */
  lead: 'This is the public record: what anyone can read from the chain without a key. Transfers of confidential assets are private: the amount, the asset, the sender and the receiver of each leg are encrypted.',
  publicPerTransfer:
    "Public for every transfer: that it exists, its ID, status and memo, how many legs it has, each leg's size in bytes, and which sides have affirmed.",
  signer:
    'Each transaction shows the account that signed it and paid its fee. That account need not be a party to the transfer: a third party or a fee relayer can submit it.',
  /** The tooltip of an "Encrypted" cell. */
  encryptedChip:
    "Stored on chain as encrypted bytes. The leg's sender and receiver, and the asset's auditors and mediators, can read it.",
  unreadable:
    'This key can’t read this leg. It is not its sender or receiver, and not an auditor or mediator of its asset.',
  asAuditor:
    "This key is an auditor of the leg's asset, so it can read the leg. An auditor only views.",
  asMediator:
    "This key is a mediator of the leg's asset. It can read the leg, and it accepts or rejects it.",
  /**
   * The account tree. The second sentence is the one of `chainSeesCopy.ts` (a leg proof's
   * hidden list), said of a transfer's proof.
   */
  accountTree:
    'Every balance update adds one leaf: a commitment, not a balance. A transfer’s proof does not say which earlier state it spends: it shows only that it is one of the leaves in the account tree.',
  /** After the indexer's Browse line (`BOUNDARY.browse`). */
  assetsPublic:
    "Creating an asset publishes its name, symbol, issuer identity, and auditor and mediator keys. Minting publishes the amount, the issuer's account and the new total supply.",
  /** Key mode, above the list (the transfer scan finds no auditor). */
  rolesNote:
    'Badges show the transfers where this key is a sender, receiver or mediator. A transfer this key only audits is found by opening it, or on the Auditing and mediation page.',
  finished:
    "The chain removes a finished transfer's encrypted legs from its storage. The transactions stay in their blocks, and an indexer keeps the encrypted bytes.",
} as const;

/** Key mode, under a decrypted leg. */
export function decryptedWith(alias: string): string {
  return `Decrypted in this browser with ${alias}. The public record beside it is unchanged, and decrypting sends nothing to the chain or the indexer.`;
}

/** `assetsPublic` in full: the indexer's Browse line (`BOUNDARY.browse`), verbatim, then the observer's sentence. */
export function assetsLine(): string {
  return `${BOUNDARY.browse} ${OBSERVER_COPY.assetsPublic}`;
}

/** The indexer's lag line (`lagNote`), unchanged (`null` when in sync). */
export function listLagNote(status: IndexerStatusView): string | null {
  return lagNote(status);
}

/** The badge of an indexer row above the finalized head. */
export const NOT_FINAL_YET = 'not final yet';

/** Why a key can read a leg (`asAuditor`, `asMediator`), or `null` for a party (`decryptedWith` says enough). */
export function readReason(
  role: 'sender' | 'receiver' | 'auditor' | 'mediator',
): string | null {
  if (role === 'auditor') return OBSERVER_COPY.asAuditor;
  if (role === 'mediator') return OBSERVER_COPY.asMediator;
  return null;
}
