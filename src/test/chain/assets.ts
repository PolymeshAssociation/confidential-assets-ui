/**
 * Confidential assets on the dev chain, created directly with Polkadot.js.
 */

import type { KeyringPair } from '@/dev/chain/accounts';
import type { WaitFor } from '@/dev/chain/tx';
import { sendAs } from '@/dev/chain/tx';
import type { ApiPromise } from '@polkadot/api';
import type { BTreeMap, BTreeSet } from '@polkadot/types';
import type {
  PolymeshDartBpKeysAccountPublicKey,
  PolymeshDartBpKeysEncryptionPublicKey,
} from '@polkadot/types/lookup';

export interface CreateTestAssetOptions {
  name?: string;
  symbol?: string;
  decimals?: number;
  /** Mediator account public key (0x hex) → its encryption public key (0x hex). */
  mediators?: Map<string, string>;
  /** Auditor encryption public keys (0x hex). */
  auditors?: string[];
  data?: string;
  /** Default `'inBlock'` (setup). */
  waitFor?: WaitFor;
}

/**
 * Creates a confidential asset owned by `issuer`'s identity. The identity needs the
 * `DART:AssetCreator` claim (`roleClaimCalls`; the pool's identities hold it), and auditors and
 * mediators their own role claims.
 * @returns the new asset ID, from the `ConfidentialAssets.AssetCreated` event
 */
export async function createTestAsset(
  api: ApiPromise,
  issuer: KeyringPair,
  options: CreateTestAssetOptions = {},
): Promise<number> {
  const {
    name = `Test ${Date.now()}`,
    symbol = 'TST',
    decimals = 2,
    mediators = new Map<string, string>(),
    auditors = [],
    data = '',
    waitFor = 'inBlock',
  } = options;
  const result = await sendAs(
    api,
    issuer,
    api.tx.confidentialAssets.createAsset(
      name,
      symbol,
      decimals,
      api.createType(
        'BTreeMap<PolymeshDartBpKeysAccountPublicKey, PolymeshDartBpKeysEncryptionPublicKey>',
        mediators,
      ) as BTreeMap<
        PolymeshDartBpKeysAccountPublicKey,
        PolymeshDartBpKeysEncryptionPublicKey
      >,
      api.createType(
        'BTreeSet<PolymeshDartBpKeysEncryptionPublicKey>',
        auditors,
      ) as BTreeSet<PolymeshDartBpKeysEncryptionPublicKey>,
      data,
    ),
    undefined,
    waitFor,
  );
  for (const { event } of result.events) {
    if (api.events.confidentialAssets.AssetCreated.is(event)) {
      return event.data.assetId.toNumber();
    }
  }
  throw new Error('createAsset succeeded without an AssetCreated event');
}
