/**
 * Polymesh Confidential Key Files
 *
 * DART v1 derives an account's keys from a BIP-39 mnemonic at
 * `m/44'/595'/{account}'/0/0`, and keeps them on the device as a
 * password-encrypted DART key file. Opening and writing key files (scrypt) and
 * holding the unlocked keys happen in the DART worker (`dartWorkerClient.ts`);
 * the helpers here read and edit the file's clear-text JSON only.
 */

import type { ConfidentialAccountPublicKeys } from '@/types/confidential';
import { getErrorMessage, isDartError } from '@/utils/error';
import { isHex32Lower } from '@/utils/hex';
import { isValidAccountIndex } from '@/workers/dartProtocol';
import type { DartWorkerClient } from './dartWorkerClient';

/** `MasterSeed.DART_KEY_PATH_TEMPLATE` (a handler test pins the two together). */
const DART_KEY_PATH_TEMPLATE = "m/44'/595'/{account}'/0/0";

/** The derivation path of an account index, `m/44'/595'/{account}'/0/0`. */
export function derivationPath(account: number): string {
  return DART_KEY_PATH_TEMPLATE.replace('{account}', String(account));
}

const PATH_PATTERN = /^m\/44'\/595'\/(0|[1-9][0-9]*)'\/0\/0$/;

/** The account index of a derivation path, or null if it isn't a DART path. */
export function accountFromPath(path: string | undefined): number | null {
  const match = path ? PATH_PATTERN.exec(path) : null;
  if (!match) return null;
  const account = Number(match[1]);
  return isValidAccountIndex(account) ? account : null;
}

export interface KeyFileInfo {
  name: string;
  publicKeys: ConfidentialAccountPublicKeys;
  derivationPath?: string;
  /** The account index from the derivation path, or null without one. */
  account: number | null;
  created: number;
}

/**
 * Reads the clear-text fields of a DART key file without decrypting it, to
 * preview it and detect duplicates. They aren't authenticated: opening the
 * file in the worker (`checkKeyFile`, `unlock`) checks the public keys against
 * the encrypted keys.
 *
 * Throws an Error if `json` isn't a DART key file.
 */
export function readKeyFileInfo(json: string): KeyFileInfo {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('The file is not valid JSON.');
  }
  const file = parsed as {
    type?: unknown;
    version?: unknown;
    name?: unknown;
    public?: { account?: unknown; encryption?: unknown };
    meta?: { created?: unknown; derivationPath?: unknown };
  };
  if (
    !file ||
    typeof file !== 'object' ||
    file.type !== 'dart-key-file' ||
    file.version !== 1 ||
    typeof file.name !== 'string' ||
    typeof file.public?.account !== 'string' ||
    typeof file.public?.encryption !== 'string' ||
    !isHex32Lower(file.public.account) ||
    !isHex32Lower(file.public.encryption)
  ) {
    throw new Error('This is not a DART key file.');
  }
  const path =
    typeof file.meta?.derivationPath === 'string'
      ? file.meta.derivationPath
      : undefined;
  return {
    name: file.name,
    publicKeys: {
      accountPublicKey: file.public.account,
      encryptionPublicKey: file.public.encryption,
    },
    derivationPath: path,
    account: accountFromPath(path),
    created: typeof file.meta?.created === 'number' ? file.meta.created : 0,
  };
}

/**
 * Returns `json` with its clear-text `name` replaced. The name isn't covered
 * by the encryption, so no password is needed.
 */
export function renameKeyFile(json: string, name: string): string {
  const parsed = JSON.parse(json) as Record<string, unknown>;
  parsed.name = name;
  return JSON.stringify(parsed);
}

/**
 * Re-encrypts a key file with a new password in the worker (two scrypt runs),
 * keeping its name, derivation path and creation time. Throws `InvalidPassword`
 * for a wrong old password.
 */
export async function changeKeyFilePassword(
  json: string,
  oldPassword: string,
  newPassword: string,
  keyStore: Pick<DartWorkerClient, 'changeKeyFilePassword'>,
): Promise<string> {
  const info = readKeyFileInfo(json);
  const updated = await keyStore.changeKeyFilePassword({
    keyFile: json,
    oldPassword,
    newPassword,
    name: info.name,
    derivationPath: info.derivationPath,
  });
  // Keep the original creation time and any other meta members.
  const oldMeta = (JSON.parse(json) as { meta?: Record<string, unknown> }).meta;
  const parsed = JSON.parse(updated) as { meta: Record<string, unknown> };
  parsed.meta = { ...oldMeta, ...parsed.meta, created: info.created };
  return JSON.stringify(parsed);
}

/**
 * User copy for an error from opening or writing a key file: a wrong password
 * says so; a file the library can't read is "corrupt or unsupported".
 */
export function keyFileErrorMessage(e: unknown): string {
  if (isDartError(e)) {
    switch (e.code) {
      case 'InvalidPassword':
        return getErrorMessage(e);
      case 'UnsupportedFormat':
      case 'KeyMismatch':
      case 'DecodeFailed':
      case 'TrailingBytes':
        return 'This key file is corrupt or not supported.';
    }
  }
  return getErrorMessage(e);
}
