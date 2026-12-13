import { fakeApi, fakeRecord } from '@/test/fakeEvents';
import { hex32 } from '@/test/hex';
import { newKeys, publicKeysOf } from '@/test/keys';
import { polymeshRegistry } from '@/test/polymeshRegistry';
import type { ApiPromise } from '@polkadot/api';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AssetKeySet } from '../assetKeys';
import {
  buildAssetKeyArgs,
  diffKeySets,
  queryAssetKeySet,
  queryAssetMediators,
  sameKeySet,
  splitAssetKeys,
} from '../assetKeys';
import { createConfidentialAsset } from '../createAsset';

const registry = polymeshRegistry();
const ENC_A = hex32('a1');
const ENC_B = hex32('b2');
const ENC_M = hex32('c3');
const ACC_M = hex32('d4');
const ACC_N = hex32('e5');
const BLOCK = hex32('0f');

const keysCodec = (encKeys: string[], mediators: string[]) =>
  registry.createType('Option<PolymeshDartBpAssetAssetKeys>', {
    encKeys,
    mediators,
  });
const optionOf = (type: string, value: string | null) =>
  registry.createType(`Option<${type}>`, value);

describe('splitAssetKeys', () => {
  it('encKeys minus the mediators’ own keys are the auditors', () => {
    expect(
      splitAssetKeys([ENC_A, ENC_M], [ACC_M], (acc) =>
        acc === ACC_M ? ENC_M : null,
      ),
    ).toEqual({
      auditors: [ENC_A],
      mediators: [{ accountKey: ACC_M, encryptionKey: ENC_M }],
      usesSharedKey: false,
    });
  });

  it('a mediator whose own key is not in encKeys sets usesSharedKey', () => {
    const split = splitAssetKeys([ENC_A, ENC_B], [ACC_M], () => ENC_M);
    expect(split.usesSharedKey).toBe(true);
    expect(split.mediators).toEqual([]);
    expect(split.auditors).toEqual([ENC_A, ENC_B]);
  });

  it('a mediator account with no encryption key sets usesSharedKey', () => {
    expect(splitAssetKeys([ENC_A], [ACC_N], () => null).usesSharedKey).toBe(
      true,
    );
  });
});

describe('sameKeySet', () => {
  const set = (over: Partial<AssetKeySet> = {}): AssetKeySet => ({
    assetId: '7',
    blockHash: BLOCK,
    auditors: [ENC_A],
    mediators: [],
    usesSharedKey: false,
    encoded: '0x0401',
    ...over,
  });

  it('equal for the same encoded keys, different for another asset or another key', () => {
    expect(sameKeySet(set(), set({ blockHash: hex32('ee') }))).toBe(true);
    expect(sameKeySet(set(), set({ assetId: '8' }))).toBe(false);
    expect(sameKeySet(set(), set({ encoded: '0x0402' }))).toBe(false);
  });
});

describe('diffKeySets', () => {
  it('added, removed and kept per role; changed is false for the same lists in another order and another hex case', () => {
    const current = {
      auditors: [ENC_A, ENC_B],
      mediators: [{ accountKey: ACC_M, encryptionKey: ENC_M }],
    };
    const diff = diffKeySets(current, {
      auditors: [ENC_A, ENC_M],
      mediators: [],
    });
    expect(diff).toEqual({
      auditors: { added: [ENC_M], removed: [ENC_B], kept: [ENC_A] },
      mediators: { added: [], removed: [ENC_M], kept: [] },
      changed: true,
    });

    const same = diffKeySets(current, {
      auditors: [ENC_B.toUpperCase().replace('0X', '0x'), ENC_A],
      mediators: [ENC_M],
    });
    expect(same.changed).toBe(false);
    expect(same.auditors.kept).toEqual([ENC_B, ENC_A]);
  });
});

/** A fake API whose best head reads `keys` and each account's own encryption key. */
function readApi(
  keys: ReturnType<typeof keysCodec>,
  own: Record<string, string | null>,
  failWith?: Error,
) {
  const at = vi.fn(async () => ({
    query: {
      confidentialAssets: {
        keys: async () => {
          if (failWith) throw failWith;
          return keys;
        },
        accountEncryptionKey: async (account: string) =>
          optionOf('PolymeshDartBpKeysEncryptionPublicKey', own[account]),
      },
    },
  }));
  const api = {
    rpc: {
      chain: {
        getHeader: async () => ({ hash: registry.createType('Hash', BLOCK) }),
      },
    },
    at,
  } as unknown as ApiPromise;
  return { api, at };
}

describe('queryAssetKeySet', () => {
  it('reads keys and each mediator’s encryption key at one block', async () => {
    const keys = keysCodec([ENC_A, ENC_M], [ACC_M]);
    const { api, at } = readApi(keys, { [ACC_M]: ENC_M });
    const set = await queryAssetKeySet(api, '7');
    expect(at).toHaveBeenCalledTimes(1);
    expect(set).toEqual({
      assetId: '7',
      blockHash: BLOCK,
      auditors: [ENC_A],
      mediators: [{ accountKey: ACC_M, encryptionKey: ENC_M }],
      usesSharedKey: false,
      encoded: keys.unwrap().toHex(),
    });
  });

  it('rethrows a chain error, and throws for an asset without keys', async () => {
    const boom = new Error('connection lost');
    await expect(
      queryAssetKeySet(readApi(keysCodec([], []), {}, boom).api, '7'),
    ).rejects.toBe(boom);
    const none = registry.createType(
      'Option<PolymeshDartBpAssetAssetKeys>',
      null,
    ) as unknown as ReturnType<typeof keysCodec>;
    await expect(queryAssetKeySet(readApi(none, {}).api, '7')).rejects.toThrow(
      'no keys for asset 7',
    );
  });
});

describe('queryAssetMediators', () => {
  it('reads every mediator, with its own encryption key or null, at one block', async () => {
    // ACC_N has no encryption key of its own: it is listed, not dropped.
    const keys = keysCodec([ENC_A, ENC_M], [ACC_M, ACC_N]);
    const { api, at } = readApi(keys, { [ACC_M]: ENC_M });
    expect(await queryAssetMediators(api, '7')).toEqual([
      { accountKey: ACC_M, encryptionKey: ENC_M },
      { accountKey: ACC_N, encryptionKey: null },
    ]);
    expect(at).toHaveBeenCalledTimes(1);
  });

  it('is empty for an asset without keys, and rethrows a chain error', async () => {
    const none = registry.createType(
      'Option<PolymeshDartBpAssetAssetKeys>',
      null,
    ) as unknown as ReturnType<typeof keysCodec>;
    expect(await queryAssetMediators(readApi(none, {}).api, '7')).toEqual([]);
    const boom = new Error('connection lost');
    await expect(
      queryAssetMediators(readApi(keysCodec([], [ACC_M]), {}, boom).api, '7'),
    ).rejects.toBe(boom);
  });
});

/** A fake API for building arguments: `encryptionKeyAccount` and real `createType`. */
function buildApi(accounts: Record<string, string | null>) {
  const createAsset = vi.fn((...args: unknown[]) => ({ args }));
  const api = Object.assign(fakeApi(), {
    createType: (type: string, value: unknown) =>
      registry.createType(type, value),
    query: {
      confidentialAssets: {
        encryptionKeyAccount: async (enc: string) =>
          optionOf('PolymeshDartBpKeysAccountPublicKey', accounts[enc] ?? null),
      },
    },
    tx: { confidentialAssets: { createAsset } },
  }) as unknown as ApiPromise;
  (
    api.events.confidentialAssets as unknown as Record<string, unknown>
  ).AssetCreated = {
    is: (e: { method: string }) => e.method === 'AssetCreated',
  };
  return { api, createAsset };
}

describe('buildAssetKeyArgs', () => {
  it('resolves each mediator through encryptionKeyAccount; names an unregistered mediator key', async () => {
    const { api } = buildApi({ [ENC_M]: ACC_M });
    const { mediatorKeys, auditorKeys } = await buildAssetKeyArgs(
      api,
      [ENC_A],
      [ENC_M],
    );
    expect(mediatorKeys.toJSON()).toEqual({ [ACC_M]: ENC_M });
    expect(auditorKeys.toJSON()).toEqual([ENC_A]);

    await expect(buildAssetKeyArgs(api, [], [ENC_B])).rejects.toThrow(
      `Mediator encryption key ${ENC_B} is not registered on-chain`,
    );
  });
});

describe('createConfidentialAsset', () => {
  const keys = [newKeys(), newKeys()];
  let auditor: string;
  let mediator: { accountPublicKey: string; encryptionPublicKey: string };
  beforeAll(() => {
    auditor = publicKeysOf(keys[0]).encryptionPublicKey;
    mediator = publicKeysOf(keys[1]);
  });
  afterAll(() => keys.forEach((k) => k.clear()));

  it('still builds the same createAsset arguments', async () => {
    const { api, createAsset } = buildApi({
      [mediator.encryptionPublicKey]: mediator.accountPublicKey,
    });
    const submitTransaction = vi.fn(async () => ({
      txHash: '0x01',
      blockHash: BLOCK,
      blockNumber: 3,
      txIndex: 1,
      events: [
        fakeRecord({
          section: 'confidentialAssets',
          method: 'AssetCreated',
          data: { assetId: { toString: () => '42' } },
        }),
      ],
    }));
    const result = await createConfidentialAsset({
      name: 'Name',
      symbol: 'SYM',
      decimals: 2,
      metadata: { assetType: 'Equity' },
      auditors: [` ${auditor} `],
      mediators: [mediator.encryptionPublicKey],
      polkadotApi: api,
      submitTransaction,
    });
    expect(result.assetId).toBe('42');
    const [name, symbol, decimals, mediators, auditors, data] = createAsset.mock
      .calls[0] as [
      string,
      string,
      number,
      { toJSON(): unknown },
      { toJSON(): unknown },
      string,
    ];
    expect([name, symbol, decimals]).toEqual(['Name', 'SYM', 2]);
    expect(mediators.toJSON()).toEqual({
      [mediator.accountPublicKey]: mediator.encryptionPublicKey,
    });
    expect(auditors.toJSON()).toEqual([auditor]);
    expect(typeof data).toBe('string');
    expect(submitTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ tag: 'confidentialAssets.createAsset' }),
    );
  });
});
