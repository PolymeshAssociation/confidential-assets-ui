import { keysFromMnemonic, newMnemonic, publicKeysOf } from '@/test/keys';
import { encryptKeyFile } from '@polymesh/dart-wasm';
import { describe, expect, it, vi } from 'vitest';
import {
  accountFromPath,
  changeKeyFilePassword,
  derivationPath,
  keyFileErrorMessage,
  readKeyFileInfo,
  renameKeyFile,
} from '../keyManager';

describe('derivationPath', () => {
  it('fills in the account index', () => {
    expect(derivationPath(7)).toBe("m/44'/595'/7'/0/0");
  });

  it('round-trips through accountFromPath', () => {
    expect(accountFromPath(derivationPath(12))).toBe(12);
    expect(accountFromPath("m/44'/60'/0'/0/0")).toBeNull();
    expect(accountFromPath(undefined)).toBeNull();
  });
});

// One scrypt run (about half a second) for the whole file.
describe('key file JSON', () => {
  const keys = keysFromMnemonic(newMnemonic(), 3);
  const expected = publicKeysOf(keys);
  const json = encryptKeyFile(
    keys,
    'correct horse',
    'Treasury',
    derivationPath(3),
  );
  keys.clear();

  it('stores name, public keys and derivation path in clear', () => {
    const info = readKeyFileInfo(json);
    expect(info.name).toBe('Treasury');
    expect(info.publicKeys).toEqual(expected);
    expect(info.derivationPath).toBe("m/44'/595'/3'/0/0");
    expect(info.account).toBe(3);
  });

  it('renames without a password', () => {
    expect(readKeyFileInfo(renameKeyFile(json, 'Ops')).name).toBe('Ops');
  });

  it('changes the password in the key store, keeping name, path and creation time', async () => {
    const created = readKeyFileInfo(json).created;
    const reencrypted = JSON.stringify({
      ...JSON.parse(json),
      meta: { created: created + 1000, derivationPath: derivationPath(3) },
    });
    const keyStore = { changeKeyFilePassword: vi.fn(async () => reencrypted) };
    const updated = await changeKeyFilePassword(
      json,
      'correct horse',
      'new password',
      keyStore,
    );
    expect(keyStore.changeKeyFilePassword).toHaveBeenCalledWith({
      keyFile: json,
      oldPassword: 'correct horse',
      newPassword: 'new password',
      name: 'Treasury',
      derivationPath: "m/44'/595'/3'/0/0",
    });
    expect(readKeyFileInfo(updated).created).toBe(created);
    expect(readKeyFileInfo(updated).account).toBe(3);
  });
}, 30_000);

describe('readKeyFileInfo', () => {
  it('rejects JSON that is not a DART key file', () => {
    expect(() => readKeyFileInfo('{"version":1}')).toThrow();
    expect(() => readKeyFileInfo('not json')).toThrow();
  });
});

describe('keyFileErrorMessage', () => {
  it('calls an unreadable file corrupt or unsupported', () => {
    const e = Object.assign(new Error('x'), {
      name: 'DartWasmError',
      code: 'KeyMismatch',
    });
    expect(keyFileErrorMessage(e)).toBe(
      'This key file is corrupt or not supported.',
    );
  });
});
