import type { AssetDetails } from '@/types/asset';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildLegInput, isSelfLeg, SELF_TRANSFER_REFUSED } from '../legInputs';

/** Every library object made, in order, and the next constructor call to fail. */
const made = vi.hoisted(() => ({
  log: [] as { kind: string; args: unknown[] }[],
  failOn: null as string | null,
}));

vi.mock('@polymesh/dart-wasm', () => {
  const fake = (kind: string) =>
    class {
      readonly kind = kind;
      readonly args: unknown[];
      free = vi.fn();
      constructor(...args: unknown[]) {
        if (made.failOn === `${kind}#${made.log.length}`) {
          throw new Error(`${kind} failed`);
        }
        this.args = args;
        made.log.push({ kind, args });
      }
    };
  return {
    AssetState: fake('AssetState'),
    AccountPublicKeys: fake('AccountPublicKeys'),
  };
});

const SENDER = { accountPublicKey: '0xs', encryptionPublicKey: '0xse' };
const RECEIVER = { accountPublicKey: '0xr', encryptionPublicKey: '0xre' };
const LEG = { assetId: '7', amount: 5n, sender: SENDER, receiver: RECEIVER };
const KEYS_BYTES = new Uint8Array([1, 2, 3]);

function details(overrides: Partial<AssetDetails> = {}): AssetDetails {
  return {
    assetId: '7',
    name: 'Asset',
    symbol: 'A',
    decimals: 0,
    totalSupply: '0',
    ownerDid: '0xdid',
    mediators: ['0xm'],
    auditors: [],
    assetKeysRaw: { toU8a: () => KEYS_BYTES },
    frozen: false,
    frozenBy: null,
    fetchedAt: 0,
    ...overrides,
  } as AssetDetails;
}

beforeEach(() => {
  made.log = [];
  made.failOn = null;
});

describe('buildLegInput', () => {
  it('reads the asset fresh and builds the asset state and both parties’ keys', async () => {
    const asset = details();
    const getAssetDetails = vi.fn(async () => asset);
    const owned: { free(): void }[] = [];
    const input = await buildLegInput(LEG, getAssetDetails, owned);

    expect(getAssetDetails).toHaveBeenCalledWith('7', true);
    expect(made.log).toEqual([
      { kind: 'AssetState', args: [7, KEYS_BYTES, false] },
      { kind: 'AccountPublicKeys', args: [SENDER] },
      { kind: 'AccountPublicKeys', args: [RECEIVER] },
    ]);
    expect(input.assetDetails).toBe(asset);
    expect(owned).toEqual([
      input.assetState,
      input.senderPublicKeys,
      input.receiverPublicKeys,
    ]);
  });

  it.each([
    ['not found', null, 'Asset details not found for asset ID: 7'],
    [
      'frozen',
      details({ frozen: true }),
      'Asset 7 is frozen. Settlements cannot be created for a frozen asset.',
    ],
    [
      'without keys',
      details({ assetKeysRaw: undefined }),
      'Asset 7 has no keys on chain, so a settlement leg cannot be built for it.',
    ],
  ])(
    'refuses an asset %s before building anything',
    async (_, asset, message) => {
      const owned: { free(): void }[] = [];
      await expect(
        buildLegInput(LEG, async () => asset, owned),
      ).rejects.toThrow(message);
      expect(made.log).toEqual([]);
      expect(owned).toEqual([]);
    },
  );

  it('refuses a leg whose sender and receiver are the same account, before reading anything', async () => {
    const getAssetDetails = vi.fn(async () => details());
    const owned: { free(): void }[] = [];
    const self = {
      ...LEG,
      // The same key in another case, without its 0x: still the same account.
      receiver: { accountPublicKey: 'S', encryptionPublicKey: '0xse' },
    };
    await expect(buildLegInput(self, getAssetDetails, owned)).rejects.toThrow(
      SELF_TRANSFER_REFUSED,
    );
    expect(getAssetDetails).not.toHaveBeenCalled();
    expect(made.log).toEqual([]);
  });

  it('checks frozen before the keys', async () => {
    await expect(
      buildLegInput(
        LEG,
        async () => details({ frozen: true, assetKeysRaw: undefined }),
        [],
      ),
    ).rejects.toThrow(/is frozen/);
  });

  it.each([
    ['the sender’s keys', 'AccountPublicKeys#1', ['AssetState']],
    [
      'the receiver’s keys',
      'AccountPublicKeys#2',
      ['AssetState', 'AccountPublicKeys'],
    ],
  ])(
    'leaves every object made on owned when %s fail',
    async (_, failOn, kinds) => {
      made.failOn = failOn;
      const owned: { free(): void }[] = [];
      await expect(
        buildLegInput(LEG, async () => details(), owned),
      ).rejects.toThrow(/failed/);
      expect(owned.map((o) => (o as unknown as { kind: string }).kind)).toEqual(
        kinds,
      );
    },
  );

  it('appends to objects already owned by earlier legs', async () => {
    const earlier = { free: vi.fn() };
    const owned: { free(): void }[] = [earlier];
    await buildLegInput(LEG, async () => details(), owned);
    expect(owned).toHaveLength(4);
    expect(owned[0]).toBe(earlier);
  });
});

describe('isSelfLeg', () => {
  it('compares the account keys, ignoring case and 0x', () => {
    expect(isSelfLeg('0xAB', 'ab')).toBe(true);
    expect(isSelfLeg('0xab', '0xac')).toBe(false);
  });
  it('is false while either key is empty', () => {
    expect(isSelfLeg('', '')).toBe(false);
    expect(isSelfLeg('0xab', ' ')).toBe(false);
  });
});
