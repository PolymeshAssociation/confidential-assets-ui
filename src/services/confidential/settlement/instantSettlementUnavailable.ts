/**
 * The refusal of an instant settlement or a draft before anything is built: its reasons and
 * their messages. Its own module, so that `instantPartySlots` and `executeInstantSettlement`
 * don't import each other.
 */

export type InstantSettlementUnavailableReason =
  | 'noLegs'
  | 'noSigner'
  | 'stateUsedTwice'
  | 'stateMissing'
  | 'insufficientBalance';

/** The transfer can't be settled instantly. Nothing was built or sent. */
export class InstantSettlementUnavailableError extends Error {
  readonly reason: InstantSettlementUnavailableReason;
  readonly legId?: number;
  readonly accountPublicKey?: string;

  constructor(
    reason: InstantSettlementUnavailableReason,
    detail: { legId?: number; accountPublicKey?: string } = {},
  ) {
    super(UNAVAILABLE_MESSAGES[reason]);
    this.name = 'InstantSettlementUnavailableError';
    this.reason = reason;
    if (detail.legId !== undefined) this.legId = detail.legId;
    if (detail.accountPublicKey !== undefined) {
      this.accountPublicKey = detail.accountPublicKey;
    }
  }
}

const UNAVAILABLE_MESSAGES: Record<InstantSettlementUnavailableReason, string> =
  {
    noLegs: 'At least one leg is required.',
    noSigner:
      'Connect a wallet to settle instantly: every proof is built for the account that signs.',
    stateUsedTwice:
      'One transaction can update an account’s balance of an asset once. Create the transfer and affirm each leg instead.',
    stateMissing:
      'A party has no saved state for the asset on this device. Register it for the asset first.',
    insufficientBalance: 'A sender’s balance does not cover its leg’s amount.',
  };
