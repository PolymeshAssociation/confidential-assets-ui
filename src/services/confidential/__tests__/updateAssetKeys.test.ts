import { TransactionError } from '@/services/transaction/outcome';
import { extrinsicFailed, fakeRecord } from '@/test/fakeEvents';
import { newKeys, publicKeysOf } from '@/test/keys';
import type { AccountKeys } from '@polymesh/dart-wasm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AssetAdminRefusedError } from '../assetAdminErrors';
import type { AssetKeySet } from '../assetKeys';
import { MissingRoleClaimError } from '../createAsset';
import {
  AssetKeysChangedError,
  UPDATE_KEYS_MISSING_ROLE_CLAIM_MESSAGE,
  updateConfidentialAssetKeys,
} from '../updateAssetKeys';
import {
  BLOCK,
  LEAF,
  adminApi,
  included,
  leafEvent,
  registry,
} from './fixtures/assetAdmin';

let keys: AccountKeys[];
let auditor: string;
let oldAuditor: string;
let mediator: { accountPublicKey: string; encryptionPublicKey: string };

beforeAll(() => {
  keys = [newKeys(), newKeys(), newKeys()];
  auditor = publicKeysOf(keys[0]).encryptionPublicKey;
  oldAuditor = publicKeysOf(keys[1]).encryptionPublicKey;
  mediator = publicKeysOf(keys[2]);
});
afterAll(() => keys.forEach((k) => k.clear()));

/** The chain's key set: one auditor, `oldAuditor`. */
function chainKeys(encKeys: string[]) {
  return registry.createType('Option<PolymeshDartBpAssetAssetKeys>', {
    encKeys,
    mediators: [],
  }) as unknown as { unwrap(): { toHex(): string } };
}

function expectedSet(encoded: string): AssetKeySet {
  return {
    assetId: '7',
    blockHash: BLOCK,
    auditors: [oldAuditor],
    mediators: [],
    usesSharedKey: false,
    encoded,
  };
}

/** A fake API whose chain holds `onChain` and knows `mediator`'s account. */
function api(onChain: string[]) {
  const fake = adminApi();
  const keysOption = chainKeys(onChain);
  const at = vi.fn(async () => ({
    query: {
      confidentialAssets: {
        keys: async () => keysOption,
        accountEncryptionKey: async () =>
          registry.createType('Option<PolymeshDartBpKeysEncryptionPublicKey>'),
      },
    },
  }));
  Object.assign(fake.api, {
    createType: (type: string, value: unknown) =>
      registry.createType(type, value),
    rpc: {
      chain: {
        getHeader: async () => ({ hash: registry.createType('Hash', BLOCK) }),
      },
    },
    at,
    query: {
      confidentialAssets: {
        encryptionKeyAccount: async (enc: string) =>
          registry.createType(
            'Option<PolymeshDartBpKeysAccountPublicKey>',
            enc === mediator.encryptionPublicKey
              ? mediator.accountPublicKey
              : null,
          ),
      },
    },
  });
  return { ...fake, at, encoded: keysOption.unwrap().toHex() };
}

const updatedEvent = (
  assetId: number,
  auditors: string[],
  mediators: Record<string, string>,
) =>
  fakeRecord({
    section: 'confidentialAssets',
    method: 'AssetUpdated',
    data: {
      assetId: registry.createType('u32', assetId),
      auditors: registry.createType(
        'BTreeSet<PolymeshDartBpKeysEncryptionPublicKey>',
        auditors,
      ),
      mediators: registry.createType(
        'BTreeMap<PolymeshDartBpKeysAccountPublicKey, PolymeshDartBpKeysEncryptionPublicKey>',
        mediators,
      ),
    },
  });

describe('updateConfidentialAssetKeys', () => {
  it('refuses an empty key set and a malformed key before any read or submit', async () => {
    const fake = api([oldAuditor]);
    const submitTransaction = vi.fn();
    const base = {
      assetId: '7',
      expected: expectedSet(fake.encoded),
      polkadotApi: fake.api,
      submitTransaction,
    };
    await expect(
      updateConfidentialAssetKeys({ ...base, auditors: [], mediators: [] }),
    ).rejects.toThrow('at least one auditor or mediator');
    await expect(
      updateConfidentialAssetKeys({
        ...base,
        auditors: ['0x1234'],
        mediators: [],
      }),
    ).rejects.toThrow('Auditor key 0x1234');
    expect(fake.at).not.toHaveBeenCalled();
    expect(submitTransaction).not.toHaveBeenCalled();
  });

  it('throws AssetKeysChangedError, without submitting, when the chain’s keys differ from expected', async () => {
    const fake = api([auditor]);
    const submitTransaction = vi.fn();
    const err = await updateConfidentialAssetKeys({
      assetId: '7',
      auditors: [auditor],
      mediators: [],
      expected: expectedSet(chainKeys([oldAuditor]).unwrap().toHex()),
      polkadotApi: fake.api,
      submitTransaction,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AssetKeysChangedError);
    expect((err as AssetKeysChangedError).current).toMatchObject({
      auditors: [auditor],
      encoded: fake.encoded,
    });
    expect(submitTransaction).not.toHaveBeenCalled();
  });

  it('submits updateAssetKeys with the mediator map and the auditor set', async () => {
    const fake = api([oldAuditor]);
    const submitTransaction = vi.fn(async () =>
      included([
        updatedEvent(7, [auditor], {
          [mediator.accountPublicKey]: mediator.encryptionPublicKey,
        }),
        leafEvent(7, LEAF),
      ]),
    );
    await updateConfidentialAssetKeys({
      assetId: '7',
      auditors: [auditor],
      mediators: [mediator.encryptionPublicKey],
      expected: expectedSet(fake.encoded),
      polkadotApi: fake.api,
      submitTransaction,
    });
    const [assetId, mediators, auditors] = fake.updateAssetKeys.mock
      .calls[0] as [string, { toJSON(): unknown }, { toJSON(): unknown }];
    expect(assetId).toBe('7');
    expect(mediators.toJSON()).toEqual({
      [mediator.accountPublicKey]: mediator.encryptionPublicKey,
    });
    expect(auditors.toJSON()).toEqual([auditor]);
    expect(submitTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ tag: 'confidentialAssets.updateAssetKeys' }),
    );
  });

  it('returns the lists of AssetUpdated and the leaf', async () => {
    const fake = api([oldAuditor]);
    const result = await updateConfidentialAssetKeys({
      assetId: '7',
      auditors: [auditor],
      mediators: [mediator.encryptionPublicKey],
      expected: expectedSet(fake.encoded),
      polkadotApi: fake.api,
      submitTransaction: async () =>
        included([
          leafEvent(8, '0x' + '99'.repeat(32)),
          updatedEvent(7, [auditor], {
            [mediator.accountPublicKey]: mediator.encryptionPublicKey,
          }),
          leafEvent(7, LEAF),
        ]),
    });
    expect(result).toMatchObject({
      auditors: [auditor],
      mediators: [
        {
          accountKey: mediator.accountPublicKey,
          encryptionKey: mediator.encryptionPublicKey,
        },
      ],
      assetLeaf: LEAF,
      blockNumber: 9,
    });
  });

  const refusedWith = async (name: string) => {
    const fake = api([oldAuditor]);
    const refusal = new TransactionError({
      stage: 'included',
      events: [extrinsicFailed(name)],
      error: name,
    });
    const err = await updateConfidentialAssetKeys({
      assetId: '7',
      auditors: [auditor],
      mediators: [],
      expected: expectedSet(fake.encoded),
      polkadotApi: fake.api,
      submitTransaction: async () => {
        throw refusal;
      },
    }).catch((e: unknown) => e);
    return { err, refusal };
  };

  it('maps MissingRequiredClaim to MissingRoleClaimError with the update message', async () => {
    const { err, refusal } = await refusedWith('MissingRequiredClaim');
    expect(err).toBeInstanceOf(MissingRoleClaimError);
    expect((err as Error).message).toBe(UPDATE_KEYS_MISSING_ROLE_CLAIM_MESSAGE);
    expect((err as MissingRoleClaimError).cause).toBe(refusal);
  });

  it('wraps EncryptionKeyMissing as AssetAdminRefusedError', async () => {
    const { err } = await refusedWith('EncryptionKeyMissing');
    expect(err).toBeInstanceOf(AssetAdminRefusedError);
    expect((err as AssetAdminRefusedError).dispatchError).toBe(
      'EncryptionKeyMissing',
    );
  });

  it('names an unregistered mediator key without submitting', async () => {
    const fake = api([oldAuditor]);
    const submitTransaction = vi.fn();
    await expect(
      updateConfidentialAssetKeys({
        assetId: '7',
        auditors: [],
        mediators: [auditor],
        expected: expectedSet(fake.encoded),
        polkadotApi: fake.api,
        submitTransaction,
      }),
    ).rejects.toThrow(`Mediator encryption key ${auditor} is not registered`);
    expect(submitTransaction).not.toHaveBeenCalled();
  });
});
