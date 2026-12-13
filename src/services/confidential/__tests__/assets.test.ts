import { keysFromMnemonic, newMnemonic, publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import type { AccountKeys } from '@polymesh/dart-wasm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { validateAssetKeys } from '../createAsset';
import { createDirectDart } from '../dartDirect';
import { stateRecord } from '../helpers';
import { mintConfidentialAsset } from '../mintAsset';
import { StateNotSpendableError } from '../stateErrors';

const DID = '0x' + '11'.repeat(32);

describe('validateAssetKeys', () => {
  let keys: AccountKeys;
  beforeAll(() => {
    keys = keysFromMnemonic(newMnemonic(), 0);
  });
  afterAll(() => keys.clear());

  it('needs at least one auditor or mediator', () => {
    expect(() => validateAssetKeys([], [])).toThrow(
      'at least one auditor or mediator',
    );
  });

  it('accepts a valid encryption public key as auditor or mediator', () => {
    const enc = publicKeysOf(keys).encryptionPublicKey;
    expect(() => validateAssetKeys([enc], [])).not.toThrow();
    expect(() => validateAssetKeys([], [enc])).not.toThrow();
  });

  it('rejects the identity, a malformed key and a non-hex key, naming the role', () => {
    const identity = '0x' + '00'.repeat(32);
    expect(() => validateAssetKeys([identity], [])).toThrow(
      `Auditor key ${identity} is not a valid encryption public key`,
    );
    expect(() => validateAssetKeys([], ['0x1234'])).toThrow(
      'Mediator key 0x1234',
    );
    expect(() => validateAssetKeys(['not hex'], [])).toThrow('Auditor key');
  });
});

describe('mintConfidentialAsset guards', () => {
  let keys: AccountKeys;
  let record: AccountAssetStateRecord;

  beforeAll(() => {
    keys = keysFromMnemonic(newMnemonic(), 0);
    const registration = keys.accountAssetRegistration(1, DID);
    const state = registration.accountAssetState();
    state.setLeafIndex(3n);
    record = stateRecord(
      { version: 1, accountPublicKey: '0x01', assetId: '1' },
      state,
    );
    state.free();
    registration.free();
  });
  afterAll(() => keys.clear());

  const params = (
    overrides: Partial<Parameters<typeof mintConfidentialAsset>[0]>,
  ) => ({
    did: DID,
    amount: 10n,
    record,
    polkadotApi: {} as ApiPromise,
    dart: createDirectDart(keys),
    submitTransaction: vi.fn(),
    persistState: vi.fn(),
    onGeneratingProof: vi.fn(),
    ...overrides,
  });

  it('refuses a pendingUnknown record before building any proof', async () => {
    const p = params({ record: { ...record, pendingUnknown: true } });
    await expect(mintConfidentialAsset(p)).rejects.toBeInstanceOf(
      StateNotSpendableError,
    );
    expect(p.onGeneratingProof).not.toHaveBeenCalled();
    expect(p.submitTransaction).not.toHaveBeenCalled();
    expect(p.persistState).not.toHaveBeenCalled();
  });

  it('refuses a zero amount', async () => {
    const p = params({ amount: 0n });
    await expect(mintConfidentialAsset(p)).rejects.toThrow('greater than zero');
    expect(p.submitTransaction).not.toHaveBeenCalled();
  });
});
