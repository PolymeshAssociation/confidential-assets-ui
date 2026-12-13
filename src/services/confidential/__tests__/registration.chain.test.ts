// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// Takes an onboarded account from the pool, registers new DART keys to it, registers it for a new asset, and checks
// the state set from the AccountStateUpdated event survives a save and reload. Then registers
// it again: refused from the saved state before anything is sent, and with nothing saved the
// chain is asked first, so nothing is sent either.
import { findAccountStateUpdated } from '@/services/transaction/events';
import { toTxOutcome } from '@/services/transaction/outcome';
import type { KeyringPair, TestIssuer } from '@/test/chain';
import {
  connectDevChain,
  newDartKeys,
  setupTestIssuer,
  submitterFor,
  takeSlot,
} from '@/test/chain';
import { publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import type { AccountKeys } from '@polymesh/dart-wasm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkAccountRegistration } from '../checkAccountRegistration';
import { createDirectDart } from '../dartDirect';
import { readStoredState, restoreAccountAssetState } from '../helpers';
import { registerConfidentialAccount } from '../registerAccount';
import {
  AlreadyRegisteredOnChainError,
  StateAlreadySavedError,
  registerConfidentialAsset,
} from '../registerAsset';

describe('account and asset registration on the dev chain', () => {
  let api: ApiPromise;
  let user: KeyringPair;
  let did: string;
  let assetId: number;
  let keys: AccountKeys;
  let issuer: TestIssuer | undefined;
  const store = new Map<string, AccountAssetStateRecord>();
  const persistState = (record: AccountAssetStateRecord) => {
    store.set(record.assetId, record);
  };

  beforeAll(async () => {
    api = await connectDevChain();
    const slot = await takeSlot();

    issuer = await setupTestIssuer(api, slot.issuer, { name: 'test asset' });
    assetId = issuer.assetId;

    // Any onboarded identity: the keys registered below are new, whatever it holds already.
    ({ pair: user, did } = slot.receiver);
    keys = newDartKeys();
  }, 240_000);

  afterAll(async () => {
    keys?.clear();
    issuer?.keys.clear();
    await api?.disconnect();
  });

  it('registers the account keys to the DID', async () => {
    await registerConfidentialAccount({
      did,
      polkadotApi: api,
      dart: createDirectDart(keys),
      submitTransaction: submitterFor(api, user),
    });
    const registeredDid = await checkAccountRegistration({
      accountPublicKey: publicKeysOf(keys).accountPublicKey,
      polkadotApi: api,
    });
    expect(registeredDid).toBe(did);
  }, 120_000);

  it('registers the account for the asset and sets the leaf index from the event', async () => {
    const result = await registerConfidentialAsset({
      assetId,
      did,
      polkadotApi: api,
      dart: createDirectDart(keys),
      submitTransaction: submitterFor(api, user),
      persistState,
    });

    const event = findAccountStateUpdated(result.events, api);
    expect(result.leafIndex).toBe(event.leafIndex.toString());
    expect(
      toTxOutcome({ stage: 'included', events: result.events }, api),
    ).toEqual({ kind: 'success', ...event });

    const record = store.get(String(assetId));
    expect(record).toBeDefined();
    expect(record!.leafIndex).toBe(event.leafIndex.toString());
    expect(record!.pendingUnknown).toBeUndefined();

    // Reload from the persisted bytes.
    const state = restoreAccountAssetState(record!.stateBytes);
    try {
      expect(state.leafIndex()).toBe(event.leafIndex);
      expect(state.balance()).toBe(0n);
      expect(state.commitment()).toBe(event.commitment);
      expect(state.hasPendingState()).toBe(false);
    } finally {
      state.free();
    }
    expect(readStoredState(record!)).toMatchObject({
      status: 'ok',
      balance: 0n,
      leafIndex: event.leafIndex,
    });

    const registered =
      await api.query.confidentialAssets.accountAssetRegistrations(
        publicKeysOf(keys).accountPublicKey,
        assetId,
      );
    expect(registered.isTrue).toBe(true);
  }, 120_000);

  it('refuses a second registration from the saved state, before anything is sent', async () => {
    const before = store.get(String(assetId));
    const submitTransaction = vi.fn();
    await expect(
      registerConfidentialAsset({
        assetId,
        did,
        polkadotApi: api,
        dart: createDirectDart(keys),
        submitTransaction,
        persistState,
        readState: (_pk, id) => store.get(id) ?? null,
      }),
    ).rejects.toBeInstanceOf(StateAlreadySavedError);
    expect(submitTransaction).not.toHaveBeenCalled();
    expect(store.get(String(assetId))).toBe(before);
  }, 120_000);

  it('asks the chain first when nothing is saved, and sends nothing if it has the registration', async () => {
    const saved: AccountAssetStateRecord[] = [];
    const submitTransaction = vi.fn(submitterFor(api, user));
    await expect(
      registerConfidentialAsset({
        assetId,
        did,
        polkadotApi: api,
        dart: createDirectDart(keys),
        submitTransaction,
        persistState: (r) => saved.push(r),
        readState: () => null,
      }),
    ).rejects.toBeInstanceOf(AlreadyRegisteredOnChainError);
    expect(submitTransaction).not.toHaveBeenCalled();
    // The state rebuilt from the keys, flagged for the resolver to find its leaf.
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ pendingUnknown: true, leafIndex: null });
  }, 120_000);
});
