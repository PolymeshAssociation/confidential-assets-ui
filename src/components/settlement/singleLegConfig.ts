/**
 * The two sides of the one-leg transfer dialog (pure): Send (the selected key sends, the
 * receiver's key is typed) and Receive (the selected key receives, the sender's key is typed).
 * Labels, placeholders and helper texts, whether the balance shows and bounds the amount, and
 * which party the selected key is.
 */

import type {
  AccountKeyMessages,
  AssetRegistrationStatus,
} from '@/services/confidential/accountKeyCheck';

export type SingleLegSide = 'send' | 'receive';

export interface SingleLegConfig {
  /** The party the selected key is; the other party's key is typed. */
  selectedParty: 'sender' | 'receiver';
  title: string;
  setupLabel: string;
  setupDescription: string;
  /** "No assets available" when registered assets are hidden (none can be used now). */
  noUsableAssets: string;
  assetLabel: string;
  assetPlaceholder: string;
  /** The asset picker's helper text, given how many registered assets are hidden. */
  assetDescription(hiddenCount: number): string | undefined;
  /** "Available Balance" above the amount. */
  showBalance: boolean;
  /** The amount must be within the selected key's balance. */
  checkBalance: boolean;
  amountLabel: string;
  amountPlaceholder: string;
  keyLabel: string;
  keyDescription: string;
  keyMessages: AccountKeyMessages;
  /** The typed party is not registered for the asset. */
  notRegistered: string;
  /** The read of the typed party's registration for the asset failed: not known either way. */
  registrationFailed: string;
  /** A note above the offer, if any. */
  note?: string;
  submitLabel: string;
  processingDescription: string;
  doneDescription: string;
  createdTitle: string;
  nextSteps: readonly string[];
  /** Thrown when no key is selected at submit. */
  noKeyError: string;
}

export const SINGLE_LEG: Record<SingleLegSide, SingleLegConfig> = {
  send: {
    selectedParty: 'sender',
    title: 'Send assets',
    setupLabel: 'Configure send',
    setupDescription: 'Set up the outbound transfer',
    noUsableAssets:
      'None of your registered assets can be sent now: their saved state is pending a transaction outcome, unsupported or missing. See the Asset Management page.',
    assetLabel: 'Asset to send',
    assetPlaceholder: 'Select asset to send',
    assetDescription: (hiddenCount) =>
      hiddenCount > 0
        ? `${hiddenCount} registered asset(s) hidden: their saved state can't be spent now`
        : undefined,
    showBalance: true,
    checkBalance: true,
    amountLabel: 'Amount to send',
    amountPlaceholder: 'Enter amount to send',
    keyLabel: 'Receiver account public key',
    keyDescription: "The receiver's account public key (64 hex chars)",
    keyMessages: {
      notRegistered: 'Receiver account is not registered on-chain',
      failed: 'Failed to validate receiver account',
    },
    notRegistered:
      'Receiver is not registered for this asset. They will need to register before they can receive the transfer.',
    registrationFailed:
      'Could not check whether the receiver is registered for this asset. Check the connection to the node, then try again.',
    submitLabel: 'Send assets',
    processingDescription: 'Sending assets...',
    doneDescription: 'Assets sent',
    createdTitle: 'Transfer instruction created!',
    nextSteps: [
      '1. Share the transfer ID with the receiver',
      '2. All parties can affirm in any order',
      '3. Once all parties have affirmed, the receiver can claim the assets',
    ],
    noKeyError: 'No sender key selected',
  },
  receive: {
    selectedParty: 'receiver',
    title: 'Receive assets',
    setupLabel: 'Configure receive',
    setupDescription: 'Set up the inbound transfer',
    noUsableAssets:
      'None of your registered assets can be used now: their saved state is pending a transaction outcome, unsupported or missing. See the Asset Management page.',
    assetLabel: 'Asset to receive',
    assetPlaceholder: 'Select asset to receive',
    assetDescription: (hiddenCount) =>
      hiddenCount > 0
        ? `Only assets you are registered for, with a usable saved state, are shown (${hiddenCount} hidden)`
        : 'Only assets that you are registered for will be shown',
    showBalance: false,
    checkBalance: false,
    amountLabel: 'Amount to receive',
    amountPlaceholder: 'Enter amount to receive',
    keyLabel: 'Sender account public key',
    keyDescription: "The sender's account public key (64 hex chars)",
    keyMessages: {
      notRegistered: 'Sender account is not registered on-chain',
      failed: 'Failed to validate sender account',
    },
    notRegistered:
      'Sender is not registered for this asset so does not currently have a balance to send',
    registrationFailed:
      'Could not check whether the sender is registered for this asset. Check the connection to the node, then try again.',
    note: 'You are creating a transfer request as the receiver. The sender will need to affirm and send the assets to you.',
    submitLabel: 'Request assets',
    processingDescription: 'Creating request...',
    doneDescription: 'Request created',
    createdTitle: 'Transfer request created!',
    nextSteps: [
      '1. Share the transfer ID with the sender',
      '2. All parties can affirm in any order',
      '3. Once all parties have affirmed, you can claim the assets',
    ],
    noKeyError: 'No receiver key selected',
  },
};

/** The leg's two parties: the selected key on its side, the typed key on the other. */
export function legParties<T>(
  config: Pick<SingleLegConfig, 'selectedParty'>,
  mine: T,
  theirs: T,
): { sender: T; receiver: T } {
  return config.selectedParty === 'sender'
    ? { sender: mine, receiver: theirs }
    : { sender: theirs, receiver: mine };
}

/**
 * The notice under the typed party's key for its registration read: "not registered", or, for a
 * read that failed, that it could not be checked, with a retry. Nothing otherwise.
 */
export function registrationNotice(
  config: Pick<SingleLegConfig, 'notRegistered' | 'registrationFailed'>,
  status: AssetRegistrationStatus,
): { text: string; retry: boolean } | null {
  if (status === 'not-registered') {
    return { text: config.notRegistered, retry: false };
  }
  if (status === 'failed') {
    return { text: config.registrationFailed, retry: true };
  }
  return null;
}
