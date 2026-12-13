/**
 * Confidential-asset role claims (dart-wasm README "Role Claims").
 */

import type { ApiPromise } from '@polkadot/api';

export type ConfidentialRole = 'AssetCreator' | 'Auditor' | 'Mediator';

/**
 * The `identity.addClaim` calls, one per role, that give `did` a
 * `KnowYourCustomer(Custom("DART:<role>"))` claim, with no expiry or `expiry` (milliseconds
 * since the epoch). Only the trusted claim issuer (Alice on the dev chain) can send them.
 */
export function roleClaimCalls(
  api: ApiPromise,
  did: string,
  roles: ConfidentialRole[],
  expiry: number | null = null,
) {
  return roles.map((role) =>
    api.tx.identity.addClaim(
      did,
      { KnowYourCustomer: { Custom: `DART:${role}` } },
      expiry,
    ),
  );
}
