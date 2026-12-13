import { TransactionError } from '@/services/transaction/outcome';
import { extrinsicFailed, fakeApi } from '@/test/fakeEvents';
import { keysFromMnemonic, newMnemonic, publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import type { AccountKeys } from '@polymesh/dart-wasm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDirectDart } from '../dartDirect';
import { stateRecord } from '../helpers';
import type { RegisterAssetParams } from '../registerAsset';
import {
  AlreadyRegisteredOnChainError,
  StateAlreadySavedError,
  registerConfidentialAsset,
} from '../registerAsset';

const DID = '0x' + '33'.repeat(32);
const ASSET_ID = 6;
const FIN = '0x' + 'f1'.repeat(32);

/** A fake API: the finalized head, the registration flag, and the extrinsic. */
function api(registered: boolean): ApiPromise {
  return Object.assign(fakeApi(), {
    rpc: {
      chain: {
        getFinalizedHead: async () => ({ toHex: () => FIN }),
        getHeader: async () => ({ number: { toNumber: () => 50 } }),
      },
    },
    at: async () => ({
      query: {
        timestamp: { now: async () => ({ toBigInt: () => 1n }) },
        confidentialAssets: {
          accountAssetRegistrations: async () => ({ isTrue: registered }),
        },
      },
    }),
    tx: {
      confidentialAssets: { registerAccountAssets: () => ({ fake: 'tx' }) },
    },
  }) as unknown as ApiPromise;
}

describe('registerConfidentialAsset', () => {
  let keys: AccountKeys;
  let accountPublicKey: string;
  beforeAll(() => {
    keys = keysFromMnemonic(newMnemonic(), 0);
    accountPublicKey = publicKeysOf(keys).accountPublicKey;
  });
  afterAll(() => keys.clear());

  /** The record a registration of ASSET_ID builds, with the given flags. */
  function registrationRecord(
    flags: Parameters<typeof stateRecord>[2],
    leafIndex?: bigint,
  ): AccountAssetStateRecord {
    const registration = keys.accountAssetRegistration(ASSET_ID, DID);
    const state = registration.accountAssetState();
    try {
      if (leafIndex !== undefined) state.setLeafIndex(leafIndex);
      return stateRecord(
        { version: 1, accountPublicKey, assetId: String(ASSET_ID) },
        state,
        flags,
      );
    } finally {
      state.free();
      registration.free();
    }
  }

  function params(
    overrides: Partial<RegisterAssetParams>,
  ): RegisterAssetParams & {
    saved: AccountAssetStateRecord[];
    removed: string[];
  } {
    const saved: AccountAssetStateRecord[] = [];
    const removed: string[] = [];
    return {
      assetId: ASSET_ID,
      did: DID,
      polkadotApi: api(false),
      dart: createDirectDart(keys),
      submitTransaction: vi.fn(),
      persistState: (r) => saved.push(r),
      readState: () => null,
      removeState: (_pk, assetId) => removed.push(assetId),
      ...overrides,
      saved,
      removed,
    };
  }

  it('re-checks for a saved state inside the lock', async () => {
    const usable = registrationRecord({}, 3n);
    const p = params({ readState: () => usable });
    await expect(registerConfidentialAsset(p)).rejects.toBeInstanceOf(
      StateAlreadySavedError,
    );
    expect(p.submitTransaction).not.toHaveBeenCalled();
    expect(p.saved).toHaveLength(0);
  });

  it('saves the flagged state before the wallet is asked to sign', async () => {
    let savedBeforeSigning: AccountAssetStateRecord[] = [];
    const p = params({});
    p.submitTransaction = vi.fn(async ({ onSigned }) => {
      savedBeforeSigning = [...p.saved];
      onSigned?.({ mortalUntilBlock: 77 });
      throw new TransactionError({ stage: 'lost', error: 'connection lost' });
    });
    await expect(registerConfidentialAsset(p)).rejects.toThrow(
      'Transaction outcome unknown',
    );
    expect(savedBeforeSigning).toHaveLength(1);
    expect(savedBeforeSigning[0]).toMatchObject({
      pendingUnknown: true,
      awaitingSignature: true,
      leafIndex: null,
      pendingTx: { kind: 'AccountAssetRegistration', rootBlock: null },
    });
    expect(p.saved).toHaveLength(3);
    expect(p.saved[1].awaitingSignature).toBeUndefined();
    expect(p.saved[1].pendingTx?.mortalUntilBlock).toBe(77);
    expect(p.saved[2]).toMatchObject({
      pendingUnknown: true,
      pendingTx: { kind: 'AccountAssetRegistration', mortalUntilBlock: 77 },
    });
    expect(p.saved[2].awaitingSignature).toBeUndefined();
  });

  it('restores what was stored when the chain refuses', async () => {
    const refusal = () =>
      vi.fn(async () => {
        throw new TransactionError({
          stage: 'included',
          events: [extrinsicFailed('AccountAlreadyRegistered')],
          error: 'refused',
        });
      });

    const existing = registrationRecord({ pendingUnknown: true });
    const withExisting = params({
      readState: () => existing,
      submitTransaction: refusal(),
    });
    await expect(registerConfidentialAsset(withExisting)).rejects.toThrow();
    expect(withExisting.saved.at(-1)).toBe(existing);
    expect(withExisting.removed).toHaveLength(0);

    const fresh = params({ submitTransaction: refusal() });
    await expect(registerConfidentialAsset(fresh)).rejects.toThrow();
    expect(fresh.removed).toEqual([String(ASSET_ID)]);
  });

  it('sends nothing and saves the state for rebuild when the chain already has the registration', async () => {
    const p = params({ polkadotApi: api(true) });
    await expect(registerConfidentialAsset(p)).rejects.toBeInstanceOf(
      AlreadyRegisteredOnChainError,
    );
    expect(p.submitTransaction).not.toHaveBeenCalled();
    expect(p.saved).toHaveLength(1);
    expect(p.saved[0]).toMatchObject({
      pendingUnknown: true,
      leafIndex: null,
      pendingTx: { kind: 'AccountAssetRegistration', rootBlock: null },
    });
    expect(p.saved[0].awaitingSignature).toBeUndefined();
    expect(p.saved[0].stateBytes).toBe(
      registrationRecord({ pendingUnknown: true }).stateBytes,
    );
  });
});
