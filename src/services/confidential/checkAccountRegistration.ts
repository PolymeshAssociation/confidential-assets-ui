/**
 * Check if a confidential account is registered on-chain
 */

import type { ApiPromise } from '@polkadot/api';

export interface CheckAccountRegistrationParams {
  /**
   * Account public key (hex string or JSON)
   */
  accountPublicKey: string;
  /**
   * Polkadot API instance
   */
  polkadotApi: ApiPromise;
}

/**
 * Reads `confidentialAssets.accountDid` for an account public key.
 *
 * @param params - Check registration parameters
 * @returns The DID the account is registered to, or null if not registered
 * @throws When the read fails. A failed read is never reported as "not registered": the
 *   caller shows it as a failed lookup.
 */
export async function checkAccountRegistration(
  params: CheckAccountRegistrationParams,
): Promise<string | null> {
  const { accountPublicKey, polkadotApi } = params;

  const result =
    await polkadotApi.query.confidentialAssets.accountDid(accountPublicKey);

  if (result.isNone || result.isEmpty) {
    return null;
  }

  return result.toString();
}
