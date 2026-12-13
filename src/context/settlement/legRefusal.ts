/**
 * What to tell the user when the chain refused a leg transaction, and what to do next.
 *
 * Keyed on the dispatch error's name (`LegProofRefusedError.dispatchError`), never on a
 * message. In every case the fee was paid and the pending state was already discarded
 * (`runLegStateProof`); on `NullifierAlreadyUsed` the record was also flagged `stale`.
 *
 * - `refresh`: the settlement changed; refresh its status.
 * - `resync`: the account state was spent elsewhere; check it against the chain.
 * - `rebuild`: the proof's tree root expired; the same action with a fresh proof may succeed.
 * - `none`: nothing specific to do.
 */

import type { LegStateProofKind } from '@/services/confidential/dartApi';
import { chainErrorMessage } from '@/utils/error';

export type LegRefusalEffect = 'none' | 'refresh' | 'resync' | 'rebuild';

export interface LegRefusalNotice {
  message: string;
  effect: LegRefusalEffect;
}

type Action = 'instant' | 'senderRevert' | 'receiverRevert' | 'other';

function actionOf(kind: LegStateProofKind): Action {
  switch (kind) {
    case 'instantSenderAffirmation':
    case 'instantReceiverAffirmation':
      return 'instant';
    case 'senderRevertAffirmation':
      return 'senderRevert';
    case 'receiverRevertAffirmation':
      return 'receiverRevert';
    default:
      return 'other';
  }
}

const NOT_ON_CHAIN =
  'This transfer is no longer on chain. It may have been finalized.';

/**
 * The notice for a refused leg transaction.
 * @param name the dispatch error's name, with or without `ConfidentialAssets.`
 * @param fallback the error's own message, used when the name has no copy
 */
export function legRefusalNotice(
  kind: LegStateProofKind,
  name: string,
  fallback: string,
): LegRefusalNotice {
  const error = name.replace(/^ConfidentialAssets\./i, '');
  const action = actionOf(kind);
  const isRevert = action === 'senderRevert' || action === 'receiverRevert';

  switch (error) {
    case 'NotLastPendingAffirmation':
      if (action === 'instant') {
        return {
          message:
            'Not settled. This was no longer the last affirmation the transfer was waiting for: another party may have rejected it, or it already executed. Your balance is unchanged; the fee was paid.',
          effect: 'refresh',
        };
      }
      break;
    case 'InvalidAffirmationStatusTransition':
      if (action === 'instant') {
        return {
          message:
            "This account has already affirmed this leg. The affirmation the transfer is waiting for is someone else's.",
          effect: 'refresh',
        };
      }
      if (isRevert) {
        return {
          message:
            'There is no affirmation to take back: this account has not affirmed this leg.',
          effect: 'refresh',
        };
      }
      break;
    case 'SettlementAlreadyExecuted':
      if (action === 'receiverRevert') {
        return {
          message:
            'Too late to reject: the transfer has executed, or it was rejected and is already finalized. If it executed, claim the amount instead.',
          effect: 'refresh',
        };
      }
      if (action === 'senderRevert') {
        return {
          message:
            'Too late to cancel: the transfer has executed, or it was rejected and is already finalized. If it executed, update your counter instead.',
          effect: 'refresh',
        };
      }
      break;
    case 'AlreadyFinalized':
      if (isRevert) {
        return {
          message:
            'This leg is already finished for this account: it was already reverted, or it was affirmed with "Affirm and settle now".',
          effect: 'refresh',
        };
      }
      if (action === 'instant') {
        return {
          message: 'This leg is already finished for this account.',
          effect: 'refresh',
        };
      }
      break;
    case 'NullifierAlreadyUsed':
      return {
        message:
          "This account's saved state was already spent by another transaction (another tab or device, or a restored backup). Nothing was built on it. It is being checked against the chain.",
        effect: 'resync',
      };
    case 'CurveTreeRootNotFound':
      return {
        message:
          "The proof's tree root expired before the transaction was included. Nothing changed. Build a fresh proof to try again.",
        effect: 'rebuild',
      };
    case 'SettlementNotFound':
    case 'LegNotFound':
      return { message: NOT_ON_CHAIN, effect: 'refresh' };
  }

  return { message: chainErrorMessage(error) ?? fallback, effect: 'none' };
}
