/**
 * Identities (DIDs) on the dev chain.
 */

import type { ApiPromise } from '@polkadot/api';

/** POLYX (6 decimals) an onboarded account gets for fees: 100,000 POLYX. */
const ONBOARD_FUNDING = 100_000_000_000n;

/** The DID (0x hex) whose primary or secondary key `address` is, or null. */
export async function getDid(
  api: ApiPromise,
  address: string,
): Promise<string | null> {
  const record = await api.query.identity.keyRecords(address);
  if (record.isNone) return null;
  const keyRecord = record.unwrap();
  if (keyRecord.isPrimaryKey) return keyRecord.asPrimaryKey.toHex();
  if (keyRecord.isSecondaryKey) return keyRecord.asSecondaryKey.toHex();
  return null;
}

/**
 * The calls that give `address` an identity and POLYX, for the dev chain's CDD provider (Alice)
 * to send: `identity.cddRegisterDidWithCdd` and a transfer.
 */
export function onboardCalls(
  api: ApiPromise,
  address: string,
  funding: bigint = ONBOARD_FUNDING,
) {
  return [
    api.tx.identity.cddRegisterDidWithCdd(address, [], null),
    api.tx.balances.transferKeepAlive(address, funding),
  ];
}
