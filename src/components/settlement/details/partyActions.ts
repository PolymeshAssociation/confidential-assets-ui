/**
 * What the transfer details offer a sender or a receiver on one leg, and how each offer shows.
 * Pure: the offers come from the chain's statuses through `legActions.ts`; the table holds the
 * labels, colours, copy and loading IDs that differ between the two parties.
 */

import type { LegStatus, SettlementRole } from '@/types/settlement';
import type { ButtonProps } from '@mantine/core';
import {
  INSTANT_RECEIVER_COPY,
  INSTANT_SENDER_COPY,
  RECEIVER_REJECT_COPY,
  RECEIVER_RELEASE_COPY,
  SENDER_CANCEL_COPY,
} from '../legActionCopy';
import { canSettleNow, revertOffer } from '../legActions';

/** The two parties of a leg that hold an amount. */
export type LegParty = Extract<SettlementRole, 'sender' | 'receiver'>;

/** A sender's or receiver's leg action: affirm, affirm and settle now, revert, or finish. */
export type PartyActionKind = 'affirm' | 'instant' | 'revert' | 'finish';

/** Every leg action the details run. A mediator affirms (`accept`) or rejects. */
export type LegAction =
  | { party: LegParty; kind: PartyActionKind }
  | { party: 'mediator'; accept: boolean };

/** What one party may do on a leg now. */
export interface PartyOffers {
  /** Affirm: the party's status and the settlement are pending, and the sender has not rejected. */
  canAffirm: boolean;
  /** "Affirm and settle now": an affirmation that is the settlement's last. */
  settlesNow: boolean;
  /** The revert of a party that affirmed (`legActions.revertOffer`). */
  revert: 'reject' | 'release' | undefined;
  /** After execution: the sender's counter update, the receiver's claim. */
  canFinish: boolean;
}

/** The chain's statuses the offers are read from. */
export interface OfferInputs {
  settlementStatus: string | undefined;
  pendingAffirmations: number | undefined;
  /** This party's status on the leg. */
  partyStatus: LegStatus | undefined;
  /** The leg's sender status: a rejecting sender stops the receiver's affirmation. */
  senderStatus: LegStatus | undefined;
}

/** The offers of one party on a leg. */
export function partyOffers(p: OfferInputs): PartyOffers {
  const canAffirm =
    p.partyStatus === 'Pending' &&
    p.settlementStatus === 'Pending' &&
    p.senderStatus !== 'Rejected';
  return {
    canAffirm,
    settlesNow:
      canAffirm &&
      canSettleNow({
        settlementStatus: p.settlementStatus,
        pendingAffirmations: p.pendingAffirmations,
        partyStatus: p.partyStatus,
      }),
    revert: revertOffer({
      settlementStatus: p.settlementStatus,
      partyStatus: p.partyStatus,
    }),
    canFinish:
      p.partyStatus === 'Affirmed' && p.settlementStatus === 'Executed',
  };
}

/** True when an offer would spend the account's saved state (it needs a spendable one). */
export function offersSpendState(offers: PartyOffers | undefined): boolean {
  return (
    !!offers &&
    (offers.canAffirm || offers.revert !== undefined || offers.canFinish)
  );
}

/** How one party's actions show. */
export interface PartyActionStyle {
  color: string;
  affirmLabel: string;
  /** Under "Affirm and settle now". */
  instantCopy: string;
  /** Under the revert button, per offer. */
  revertCopy: Record<'reject' | 'release', string | undefined>;
  finish: { label: string; color: string; variant?: ButtonProps['variant'] };
  /** The loading ID of each action on `legId`: one action runs at a time. */
  actionId: Record<PartyActionKind, (legId: number) => string>;
}

export const PARTY_ACTIONS: Record<LegParty, PartyActionStyle> = {
  sender: {
    color: 'blue',
    affirmLabel: 'Affirm as sender',
    instantCopy: INSTANT_SENDER_COPY,
    revertCopy: { reject: SENDER_CANCEL_COPY, release: undefined },
    finish: {
      label: 'Update transaction counter',
      color: 'blue',
      variant: 'light',
    },
    actionId: {
      affirm: (legId) => `sender-${legId}`,
      instant: (legId) => `instant-sender-${legId}`,
      revert: (legId) => `revert-${legId}`,
      finish: (legId) => `update-${legId}`,
    },
  },
  receiver: {
    color: 'green',
    affirmLabel: 'Affirm as receiver',
    instantCopy: INSTANT_RECEIVER_COPY,
    revertCopy: {
      reject: RECEIVER_REJECT_COPY,
      release: RECEIVER_RELEASE_COPY,
    },
    finish: { label: 'Claim assets', color: 'teal' },
    actionId: {
      affirm: (legId) => `receiver-${legId}`,
      instant: (legId) => `instant-receiver-${legId}`,
      revert: (legId) => `receiver-revert-${legId}`,
      finish: (legId) => `claim-${legId}`,
    },
  },
};

/** The loading ID of a leg action on `legId`. */
export function legActionId(action: LegAction, legId: number): string {
  if (action.party === 'mediator') {
    return action.accept
      ? `mediator-affirm-${legId}`
      : `mediator-reject-${legId}`;
  }
  return PARTY_ACTIONS[action.party].actionId[action.kind](legId);
}
