/**
 * DART keys for tests, made with the library directly (tests may hold keys on the calling
 * thread; the app keeps them in the worker).
 */

import type { AccountKeys } from '@polymesh/dart-wasm';
import { MasterSeed, generateMnemonic } from '@polymesh/dart-wasm';

/** A new random 24-word mnemonic. */
export function newMnemonic(): string {
  return generateMnemonic(24);
}

/** The keys of `account` derived from `mnemonic`. The caller must `clear()` them. */
export function keysFromMnemonic(mnemonic: string, account = 0): AccountKeys {
  const seed = MasterSeed.fromMnemonic(mnemonic.toLowerCase());
  try {
    return seed.deriveAccountKeys(account);
  } finally {
    seed.clear();
  }
}

/** New random keys (account 0 of a fresh mnemonic). The caller must `clear()` them. */
export function newKeys(): AccountKeys {
  return keysFromMnemonic(newMnemonic(), 0);
}

/** The public keys of `keys`, as `0x` hex. */
export function publicKeysOf(keys: AccountKeys): {
  accountPublicKey: string;
  encryptionPublicKey: string;
} {
  const publicKeys = keys.publicKeys();
  try {
    return publicKeys.toJs();
  } finally {
    publicKeys.free();
  }
}
