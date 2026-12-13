/**
 * Which leg actions the transfer details offer, from the chain's statuses, and how they show
 * each party. Pure.
 *
 * The services check the same conditions on chain right before building a proof
 * (`legPrechecks.ts`); these rules only decide which buttons show.
 */

import type { PartyLookupState } from '@/types/lookup';
import type { LegStatus } from '@/types/settlement';
import { sameHex } from '@/utils/hex';

/**
 * "Affirm and settle now": the settlement is pending, exactly one affirmation is left (for the
 * whole settlement, mediators included), and it is this party's for this leg.
 */
export function canSettleNow(p: {
  settlementStatus: string | undefined;
  pendingAffirmations: number | undefined;
  partyStatus: LegStatus | undefined;
}): boolean {
  return (
    p.settlementStatus === 'Pending' &&
    p.pendingAffirmations === 1 &&
    p.partyStatus === 'Pending'
  );
}

/**
 * The revert a sender or receiver can make: `reject` on a pending settlement (the revert
 * rejects it), `release` on a rejected one. Only for a party that has affirmed: a party that
 * hasn't stops the transfer by not affirming.
 */
export function revertOffer(p: {
  settlementStatus: string | undefined;
  partyStatus: LegStatus | undefined;
}): 'reject' | 'release' | undefined {
  if (p.partyStatus !== 'Affirmed') return undefined;
  if (p.settlementStatus === 'Pending') return 'reject';
  if (p.settlementStatus === 'Rejected') return 'release';
  return undefined;
}

/** The button label of a revert offer. */
export function revertLabel(
  party: 'sender' | 'receiver',
  offer: 'reject' | 'release',
): string {
  if (party === 'sender') {
    return offer === 'reject' ? 'Cancel transfer' : 'Revert affirmation';
  }
  return offer === 'reject' ? 'Reject transfer' : 'Release affirmation';
}

/** A key stored in this browser, as the details match parties against it. */
export interface LocalPartyKey {
  name: string;
  /** Account public key, `0x` hex. */
  account: string;
  /** Encryption public key, `0x` hex. */
  encryption: string;
  /** The identity the key is registered to, when known (`null`: none). */
  did?: string | null;
}

/** What the details show for one party of a leg. */
export type PartyView =
  | { kind: 'hidden' }
  /** A key from a decrypted leg that the user has not asked the node about. */
  | { kind: 'notLookedUp'; encryptionKey: string }
  | { kind: 'loading'; encryptionKey: string }
  | { kind: 'failed'; encryptionKey: string }
  | {
      kind: 'known';
      encryptionKey: string;
      /** null: no account registered this encryption key. */
      accountPublicKey: string | null;
      /** null: the account has no identity; undefined: not known yet. */
      did: string | null | undefined;
      /** The name of a key stored in this browser, when the account is one of them. */
      localName?: string;
    };

/**
 * One party of a leg, from nothing but the encryption key the decryption returned, its account
 * lookup and the keys stored here. A party the leg hides (`null`) stays hidden: it is never
 * filled from anything else. A key not stored here is looked up only once the user asked
 * (`requested`): until then it is `notLookedUp`.
 */
export function partyView(p: {
  /** From the decrypted leg; `null` when the leg hides this party. */
  encryptionKey: string | null;
  lookup: PartyLookupState | undefined;
  localKeys: readonly LocalPartyKey[];
  /** The user asked the node about this key (or it is public). Default true. */
  requested?: boolean;
}): PartyView {
  const { encryptionKey, lookup, requested = true } = p;
  if (encryptionKey === null) return { kind: 'hidden' };

  const local = p.localKeys.find((k) => sameHex(k.encryption, encryptionKey));
  if (local) {
    return {
      kind: 'known',
      encryptionKey,
      accountPublicKey: local.account,
      did: lookup?.status === 'done' ? lookup.account.did : local.did,
      localName: local.name,
    };
  }

  if (!requested) return { kind: 'notLookedUp', encryptionKey };
  if (lookup?.status !== 'done') {
    return lookup?.status === 'failed'
      ? { kind: 'failed', encryptionKey }
      : { kind: 'loading', encryptionKey };
  }
  return {
    kind: 'known',
    encryptionKey,
    accountPublicKey: lookup.account.accountPublicKey,
    did: lookup.account.did,
  };
}
