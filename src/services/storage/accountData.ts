/**
 * What goes with a deleted key: the account's records in the per-account stores, on every
 * network, and its account asset states.
 *
 * Settlement records are not removed here: key deletion leaves them.
 */

import { deleteAccountAssetStatesOfAccount } from './assetStorage';
import { deleteScansOfAccount } from './inboxStorage';
import { deleteMaxAmountSettingsOfAccount } from './oversightSettings';
import { deleteOversightScansOfAccount } from './oversightStorage';
import { deleteRegistrationLeavesOfAccount } from './registrationLeafStorage';

/**
 * Removes the account's asset states, transfer scan results, saved registration leaves, amount
 * limit and oversight console scan, on every network.
 */
export function deleteAccountData(accountPublicKey: string): void {
  deleteAccountAssetStatesOfAccount(accountPublicKey);
  deleteScansOfAccount(accountPublicKey);
  deleteRegistrationLeavesOfAccount(accountPublicKey);
  deleteMaxAmountSettingsOfAccount(accountPublicKey);
  deleteOversightScansOfAccount(accountPublicKey);
}
