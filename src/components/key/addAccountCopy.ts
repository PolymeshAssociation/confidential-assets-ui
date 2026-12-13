/**
 * User copy for "Add account" (`AddAccountModal`): more accounts from a key's recovery phrase.
 * Pure, so every sentence that takes arguments is unit-tested. The privacy sentences describe
 * `phraseAccounts.ts`: the listing reads nothing from the chain, and `findRegisteredAccounts`
 * reads `confidentialAssets.accountDid` for the listed keys in one call. If a query changes,
 * change the sentence.
 */

import { DEMO_PHRASE_REFUSED } from '@/config/demoKeys';

export { DEMO_PHRASE_REFUSED };

/** Most accounts one run adds: each costs a scrypt run of about a second. */
export const MAX_ACCOUNTS_PER_RUN = 5;

export const ADD_ACCOUNT_TITLE = 'Add an account from this recovery phrase';

/** The card and list action: tooltip and accessible name. */
export const ADD_ACCOUNT_ACTION = 'Add account from this recovery phrase';
/** The card button's short label. */
export const ADD_ACCOUNT_BUTTON = 'Add account';

export function addAccountIntro(name: string): string {
  return `One recovery phrase holds many accounts. Each has a number, starting at 0, and its own keys. Type the phrase of ${name} to make another one. The phrase is used in this browser only and is not stored.`;
}

export const PASSPHRASE_LABEL =
  'BIP-39 passphrase (only if this phrase has one)';

/** The import form's sentence for a phrase the library refuses (`InvalidInput`). */
export const INVALID_PHRASE =
  'This recovery phrase is not valid. Check that every word is spelled correctly and in order.';

export function phraseMismatch(name: string, account: number): string {
  return `These words do not give ${name} at account ${account}. Check the words, their order, and the passphrase if this phrase has one.`;
}

export const ACCOUNTS_HEADING = 'Accounts of this recovery phrase';

export function nextAccountNote(account: number): string {
  return `Account ${account} is the next one not in use. Using the lowest free number means another device can find all your accounts again by counting up from 0.`;
}

export function noChainNote(account: number): string {
  return `Not connected to a chain, so this browser cannot see which accounts are registered. Account ${account} is the next one not stored here.`;
}

/** A DID as `0x1234ab…cdef01`. */
export function shortDid(did: string): string {
  return did.length > 16 ? `${did.slice(0, 8)}…${did.slice(-6)}` : did;
}

export type AccountStatus =
  | { kind: 'stored'; name: string }
  | { kind: 'next' }
  | { kind: 'not-used' }
  | { kind: 'registered'; did: string };

export function accountStatusLabel(status: AccountStatus): string {
  switch (status.kind) {
    case 'stored':
      return `On this device as ${status.name}`;
    case 'next':
      return 'Next account';
    case 'not-used':
      return 'Not used';
    case 'registered':
      return `Registered on chain to ${shortDid(status.did)}, not on this device`;
  }
}

/** A stored key whose file records another account number than the one the phrase gives. */
export const STORED_INDEX_DIFFERS =
  'Its key file records another account number. The phrase gives these keys at this one.';

export function accountLabel(account: number): string {
  return `Account ${account}`;
}

/** Between the two runs of a listing (a key made by hand at a far account number). */
export function notListedRange(from: number, to: number): string {
  return from === to
    ? `Account ${from} is not listed.`
    : `Accounts ${from} to ${to} are not listed.`;
}

export const FIND_BUTTON = 'Look for accounts already registered on chain';

export function findDisclosure(count: number): string {
  if (count === 1) {
    return 'This asks the node whether the next account key of this phrase is registered. The node operator can link this key to earlier lookups made on the same connection, such as the check of the keys stored here.';
  }
  return `This asks the node whether each of the next ${count} account keys of this phrase is registered. The node operator can see that these keys were asked about together, and can link them to earlier lookups made on the same connection, such as the check of the keys stored here.`;
}

export function findFailed(reason: string): string {
  return `The chain lookup failed, so this list does not show which accounts are registered. ${reason}`;
}

export const SHOW_MORE = 'Show more accounts';

export const CHAIN_VIEW =
  'On chain, each account is a separate pair of public keys. The chain records no phrase and no account number, and the keys of two accounts cannot be linked from the keys alone. Accounts can still be linked by how they are used, for example when they are registered to the same identity.';

export function selectionLimit(max: number): string {
  return `Up to ${max} accounts at a time: each takes a few seconds to encrypt.`;
}

/** The default name of a new account: "{source name} (account n)". */
export function defaultAccountName(
  sourceName: string,
  account: number,
): string {
  return `${sourceName} (account ${account})`;
}

export function samePasswordLabel(name: string): string {
  return `Use the password of ${name}`;
}

export const SET_NEW_PASSWORD = 'Set a new password';

export const PASSWORD_NOTE =
  'Each account is stored as its own encrypted key file. The password protects the file on this device; the recovery phrase restores the account anywhere.';

export function submitLabel(count: number): string {
  return count === 1 ? 'Add account' : `Add ${count} accounts`;
}

export function encryptingProgress(i: number, n: number): string {
  return `Encrypting key ${i} of ${n}. This takes a few seconds each.`;
}

export function accountAdded(account: number, name: string): string {
  return `Account ${account} added as ${name}.`;
}

export function accountsAdded(count: number): string {
  return `${count} accounts added.`;
}

export function registeredNoState(account: number): string {
  return `Account ${account} is already registered on chain. Its balances are not on this device yet.`;
}

export function partialFailure(
  added: readonly string[],
  notAdded: readonly string[],
  reason: string,
): string {
  const list = (names: readonly string[]) =>
    names.length === 0 ? 'none' : names.join(', ');
  return `Added: ${list(added)}. Not added: ${list(notAdded)}. ${reason}`;
}

export function selectAccount(name: string): string {
  return `Select ${name}`;
}

export const NO_PATH_ACTION_TOOLTIP =
  'This key has no account number on record (it was imported from a secret key, or from a key file without a path). To add accounts of its phrase, use Import key with the recovery phrase and an account index.';

export const NO_PATH_LABEL = 'No derivation path';

export const NO_PATH_TOOLTIP =
  'Imported from a secret key, or from a key file that records no path.';
