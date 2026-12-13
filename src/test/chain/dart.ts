/**
 * DART accounts and a ready-made test asset on the dev chain.
 */

import type { KeyringPair } from '@/dev/chain/accounts';
import type { WaitFor } from '@/dev/chain/tx';
import { sendAs } from '@/dev/chain/tx';
import type { DartApi } from '@/services/confidential/dartApi';
import { createDirectDart } from '@/services/confidential/dartDirect';
import { newKeys, publicKeysOf } from '@/test/keys';
import type { ApiPromise } from '@polkadot/api';
import type { AccountKeys } from '@polymesh/dart-wasm';
import type { CreateTestAssetOptions } from './assets';
import { createTestAsset } from './assets';
import type { SlotMember } from './slot';

/** New random DART keys (account 0 of a fresh mnemonic). The caller must `clear()` them. */
export function newDartKeys(): AccountKeys {
  return newKeys();
}

/**
 * Registers `keys` to `pair`'s identity `did` with `confidentialAssets.registerAccounts`. The
 * chain binds the account to the signer's identity, so `pair` must be a key of `did`.
 */
export async function registerDartAccount(
  api: ApiPromise,
  pair: KeyringPair,
  did: string,
  keys: AccountKeys,
  waitFor: WaitFor = 'inBlock',
): Promise<void> {
  const proof = keys.accountRegistrationProof(did);
  let proofHex: string;
  try {
    proofHex = proof.toHex();
  } finally {
    proof.free();
  }
  await sendAs(
    api,
    pair,
    api.tx.confidentialAssets.registerAccounts(proofHex),
    undefined,
    waitFor,
  );
}

export interface TestIssuer {
  pair: KeyringPair;
  did: string;
  /** The issuer's DART keys, registered on chain. Clear them in `afterAll`. */
  keys: AccountKeys;
  /** A DartApi over `keys`, in process (`createDirectDart`), for the services. */
  dart: DartApi;
  assetId: number;
}

/**
 * An issuer with an asset: registers new DART keys to `issuer`'s identity (a pool member with
 * the `AssetCreator` and `Auditor` claims, `takeSlot().issuer`) and creates an asset whose
 * auditor is the issuer's own encryption key (the chain requires at least one auditor or
 * mediator). The issuer is not registered for the asset. Waits for inclusion only.
 */
export async function setupTestIssuer(
  api: ApiPromise,
  issuer: SlotMember,
  options: CreateTestAssetOptions = {},
): Promise<TestIssuer> {
  const { pair, did } = issuer;
  const keys = newDartKeys();
  await registerDartAccount(api, pair, did, keys);
  const assetId = await createTestAsset(api, pair, {
    auditors: [publicKeysOf(keys).encryptionPublicKey],
    ...options,
  });
  return { pair, did, keys, dart: createDirectDart(keys), assetId };
}

/**
 * Pads the account curve tree until it has at least `minLeaves` leaves (`nextAccountLeafIndex`).
 * `signer` registers fresh DART keys under its own identity and registers each for `assetId`
 * (one leaf each), `perBatch` keys to a `utility.batchAll`. Does nothing if the tree is
 * already that big. Any pool member will do (`takeSlot().fee`).
 * @returns the tree's leaf count afterwards
 */
export async function ensureAccountLeaves(
  api: ApiPromise,
  signer: SlotMember,
  assetId: number,
  minLeaves: number,
  perBatch = 20,
  waitFor: WaitFor = 'inBlock',
): Promise<number> {
  const leafCount = async () =>
    (await api.query.confidentialAssets.nextAccountLeafIndex()).toNumber();
  let count = await leafCount();
  if (count >= minLeaves) return count;

  const { pair, did } = signer;
  while (count < minLeaves) {
    const calls = [];
    for (let i = 0; i < Math.min(perBatch, minLeaves - count); i++) {
      const keys = newDartKeys();
      try {
        calls.push(
          api.tx.confidentialAssets.registerAccounts(
            toHexAndFree(keys.accountRegistrationProof(did)),
          ),
        );
        const registration = keys.accountAssetRegistration(assetId, did);
        try {
          calls.push(
            api.tx.confidentialAssets.registerAccountAssets(
              toHexAndFree(registration.batchedProof()),
            ),
          );
        } finally {
          registration.free();
        }
      } finally {
        keys.clear();
      }
    }
    await sendAs(api, pair, api.tx.utility.batchAll(calls), undefined, waitFor);
    count = await leafCount();
  }
  return count;
}

function toHexAndFree(proof: { toHex(): string; free(): void }): string {
  try {
    return proof.toHex();
  } finally {
    proof.free();
  }
}
