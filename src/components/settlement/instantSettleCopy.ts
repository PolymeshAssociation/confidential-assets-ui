/**
 * The copy of "Settle instantly" (pure): the near-miss reason, the progress line, and who is
 * asked for what.
 */

import { accountStateMessage } from '@/services/confidential/helpers';
import type {
  InstantBlocker,
  InstantPlan,
  InstantSettlementStep,
} from '@/services/confidential/settlement';
import { shortenHex } from '@/utils/shortenHex';

/** A key's name in this browser, or its shortened key. */
export type NameOf = (accountPublicKey: string) => string;

const ROLE_WORD = {
  sender: 'sender',
  receiver: 'receiver',
  mediator: 'mediator',
} as const;

/**
 * The one dimmed line shown for a near miss, for the first blocker; `null` for a blocker that
 * only means "not loaded yet" (`mediatorsUnknown`) or that a near miss can't have.
 */
export function nearMissMessage(
  blocker: InstantBlocker,
  nameOf: NameOf,
  maxLegs?: number,
): string | null {
  switch (blocker.reason) {
    case 'noSigner':
      return 'Connect a wallet to settle instantly: every proof is built for the account that signs.';
    case 'keyNotLocal':
      if (blocker.role === 'mediator') {
        return `Settle instantly needs every party’s key in this browser. The mediator’s key ${shortenHex(blocker.accountPublicKey)} isn’t stored here.`;
      }
      return null;
    case 'stateNotUsable': {
      const detail =
        blocker.status === 'locked'
          ? 'another action is using it'
          : blocker.status === 'noLeaf'
            ? 'its registration for the asset is not confirmed yet'
            : (accountStateMessage(blocker.status) ?? blocker.status);
      return `Settle instantly isn’t available: ${nameOf(blocker.accountPublicKey)}’s saved state for this asset can’t be spent now (${detail.replace(/\.$/, '')}).`;
    }
    case 'stateUsedTwice':
      return `Settle instantly isn’t available: ${nameOf(blocker.accountPublicKey)} appears twice for the same asset. One transaction can update an account’s balance of an asset once. Create the transfer and affirm each leg instead.`;
    case 'insufficientBalance':
      return `Settle instantly isn’t available: the sender’s balance doesn’t cover the amount of leg ${blocker.legId + 1}.`;
    case 'assetFrozen':
      return `Settle instantly isn’t available: the asset of leg ${blocker.legId + 1} is frozen.`;
    case 'tooManyLegs':
      return `Settle instantly isn’t available: one settlement takes at most ${maxLegs ?? 'the chain’s maximum of'} legs.`;
    case 'noLegs':
    case 'mediatorsUnknown':
      return null;
  }
}

/** Each key of the plan with its roles, e.g. "Receiver (receiver, mediator)". */
export function keysWithRoles(plan: InstantPlan, nameOf: NameOf): string {
  return plan.keys
    .map((key) => {
      const roles = [
        ...new Set([
          ...key.states.map((s) => ROLE_WORD[s.role]),
          ...(key.mediates.length > 0 ? [ROLE_WORD.mediator] : []),
        ]),
      ];
      return `${nameOf(key.accountPublicKey)} (${roles.join(', ')})`;
    })
    .join(', ');
}

/** The progress line of each step. */
export function instantStepText(
  step: InstantSettlementStep,
  nameOf: NameOf,
  signer: string,
): string {
  switch (step.phase) {
    case 'checking':
      return 'Checking each account’s saved state…';
    case 'settlementProof':
      return `Building the settlement proof for ${signer}…`;
    case 'unlocking':
      return `Unlock ${nameOf(step.accountPublicKey)} (${step.index} of ${step.of})`;
    case 'partyProof':
      return `${nameOf(step.accountPublicKey)}: proof for leg ID ${step.legId} as ${ROLE_WORD[step.role]}…`;
    case 'bundling':
      return `Bundling ${step.proofs} proofs…`;
    case 'submitting':
      return `Sign in your wallet as ${signer}. Waiting for the block to be finalized…`;
  }
}

/** The signing account as the copy names it: its wallet name, or its shortened address. */
export function signerLabel(
  account: { address: string; name?: string } | null | undefined,
): string {
  if (!account) return 'the signing account';
  const short = `${account.address.slice(0, 6)}…${account.address.slice(-6)}`;
  return account.name ? `${account.name} (${short})` : short;
}

/**
 * A party's row in the instant settlement's result: its role and the chain's leg ID, as the
 * transfer details and the "What the chain sees" panel number legs.
 */
export function partyRoleText(role: string, legId: number): string {
  return `${role}, leg ID ${legId}`;
}

/** The extra line of an unknown outcome when the transaction was an instant settlement. */
export const INSTANT_UNKNOWN_KEPT =
  'Every party’s saved state is kept until the chain shows whether it landed.';
