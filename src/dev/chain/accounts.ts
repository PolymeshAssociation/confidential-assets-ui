/**
 * Dev-chain signing accounts, for chain tests and the guided demo (dev builds only).
 */

import { Keyring } from '@polkadot/api';
import { cryptoWaitReady } from '@polkadot/util-crypto';

/** A keyring pair (the `@polkadot/keyring` type, which this package doesn't depend on directly). */
export type KeyringPair = ReturnType<Keyring['addFromUri']>;

export type DevAccountName =
  | 'Alice'
  | 'Bob'
  | 'Charlie'
  | 'Dave'
  | 'Eve'
  | 'Ferdie';

let keyring: Keyring | undefined;

/** The sr25519 keyring (waits for the crypto WASM). */
export async function devKeyring(): Promise<Keyring> {
  if (!keyring) {
    await cryptoWaitReady();
    keyring = new Keyring({ type: 'sr25519', ss58Format: 42 });
  }
  return keyring;
}

/** A well-known dev account (`//Alice`, ...). Alice is the CDD provider and trusted claim issuer. */
export async function devAccount(name: DevAccountName): Promise<KeyringPair> {
  return (await devKeyring()).addFromUri(`//${name}`);
}
