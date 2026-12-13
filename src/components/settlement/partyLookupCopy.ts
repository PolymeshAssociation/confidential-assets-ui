/**
 * Looking up the account and identity behind a decrypted leg's party keys: only on the user's
 * click, because the node learns which keys were asked about. Shared by the transfer details,
 * the settlement drafts and the oversight console.
 */

/** The button. */
export const PARTIES_LOOKUP = 'Look up their accounts';
/** Beside it. */
export const PARTIES_LOOKUP_NOTE =
  'This asks the node for the account and identity behind these two keys. Whoever runs the node learns which keys were asked about.';
/** Once looked up. */
export const PARTIES_LOOKED_UP =
  "Accounts and identities are looked up on chain from each party's encryption key. The RPC node you are connected to sees which keys are looked up.";
