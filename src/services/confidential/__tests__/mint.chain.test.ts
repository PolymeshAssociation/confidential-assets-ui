// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// Creates an asset with the createAsset service, registers the issuer's account for it, mints
// twice and checks each mint's state is committed with the AccountStateUpdated event and
// survives a save and reload. Also checks a state whose last outcome is unknown can't be
// minted from, a mint into a frozen asset, and the role-claim refusal of createAsset.
import { findAccountStateUpdated } from '@/services/transaction/events';
import type { KeyringPair, SlotMember } from '@/test/chain';
import {
  connectDevChain,
  newDartKeys,
  registerDartAccount,
  sendAs,
  submitterFor,
  takeSlot,
} from '@/test/chain';
import { publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import type { AccountKeys } from '@polymesh/dart-wasm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MissingRoleClaimError, createConfidentialAsset } from '../createAsset';
import { createDirectDart } from '../dartDirect';
import {
  assertSpendable,
  readStoredState,
  restoreAccountAssetState,
} from '../helpers';
import { mintConfidentialAsset } from '../mintAsset';
import { registerConfidentialAsset } from '../registerAsset';
import { StateNotSpendableError } from '../stateErrors';

describe('asset creation and minting on the dev chain', () => {
  let api: ApiPromise;
  let issuer: KeyringPair;
  let did: string;
  let keys: AccountKeys;
  let assetId: number;
  let outsider: SlotMember;
  const store = new Map<string, AccountAssetStateRecord>();
  const history: AccountAssetStateRecord[] = [];
  const persistState = (record: AccountAssetStateRecord) => {
    history.push(record);
    store.set(record.assetId, record);
  };
  const stored = () => {
    const record = store.get(String(assetId));
    if (!record) throw new Error('no stored state');
    return record;
  };

  beforeAll(async () => {
    api = await connectDevChain();
    const slot = await takeSlot();
    // Signs createAsset, registration and mint, so it must be the identity that owns the
    // account and the asset, with the AssetCreator claim (and Auditor for its own key).
    ({ pair: issuer, did } = slot.issuer);
    outsider = slot.fee; // no live role claim (its AssetCreator claim has expired)
    keys = newDartKeys();
    await registerDartAccount(api, issuer, did, keys);
  }, 240_000);

  afterAll(async () => {
    keys?.clear();
    await api?.disconnect();
  });

  it('creates an asset with the service', async () => {
    const result = await createConfidentialAsset({
      name: `mint test ${Date.now()}`,
      symbol: 'AFIVE',
      decimals: 2,
      metadata: { assetType: 'Equity' },
      mediators: [],
      auditors: [publicKeysOf(keys).encryptionPublicKey],
      polkadotApi: api,
      submitTransaction: submitterFor(api, issuer),
    });
    assetId = Number(result.assetId);
    expect(Number.isInteger(assetId)).toBe(true);
    const details = await api.query.confidentialAssets.details(assetId);
    expect(details.unwrap().ownerDid.toString()).toBe(did);
  }, 120_000);

  it('registers the issuer for the asset', async () => {
    await registerConfidentialAsset({
      assetId,
      did,
      polkadotApi: api,
      dart: createDirectDart(keys),
      submitTransaction: submitterFor(api, issuer),
      persistState,
    });
    expect(readStoredState(stored())).toMatchObject({
      status: 'ok',
      balance: 0n,
    });
  }, 120_000);

  const mintAndCheck = async (amount: bigint, expectedBalance: bigint) => {
    const firstSave = history.length;
    const result = await mintConfidentialAsset({
      did,
      amount,
      record: stored(),
      polkadotApi: api,
      dart: createDirectDart(keys),
      submitTransaction: submitterFor(api, issuer),
      persistState,
    });
    const event = findAccountStateUpdated(result.events, api);
    expect(result.leafIndex).toBe(event.leafIndex.toString());
    expect(result.balance).toBe(expectedBalance);

    // Three saves: before signing (flagged, awaiting the signature), once signed (flagged,
    // sent: it may land from here), and the settled record.
    const saves = history.slice(firstSave);
    expect(saves).toHaveLength(3);
    expect(saves[0].pendingUnknown).toBe(true);
    expect(saves[0].awaitingSignature).toBe(true);
    expect(saves[1].pendingUnknown).toBe(true);
    expect(saves[1].awaitingSignature).toBeUndefined();
    expect(saves[1].stateBytes).toBe(saves[0].stateBytes);
    // The transition is saved before signing. A keyring pair signs with no payload to read,
    // so no era end is recorded (the wallet path is covered in stateHealthRecovery.chain.test.ts).
    expect(saves[0].pendingTx?.kind).toBe('AssetMinting');
    expect(typeof saves[0].pendingTx?.rootBlock).toBe('number');
    expect(saves[1].pendingTx).toEqual(saves[0].pendingTx);
    expect(saves[2].pendingTx).toBeUndefined();
    expect(saves[2]).toBe(result.accountAssetState);
    expect(saves[2].pendingUnknown).toBeUndefined();
    expect(saves[2].awaitingSignature).toBeUndefined();
    expect(saves[2].leafIndex).toBe(event.leafIndex.toString());

    // The pending state saved before submitting keeps its pending update in its bytes, so the
    // guard refuses it even without the flag.
    const pending = restoreAccountAssetState(saves[0].stateBytes);
    try {
      expect(pending.hasPendingState()).toBe(true);
      expect(pending.pendingCommitment()).toBe(event.commitment);
      expect(() =>
        assertSpendable({ pendingUnknown: undefined }, pending),
      ).toThrow(StateNotSpendableError);
    } finally {
      pending.free();
    }
    expect(readStoredState(saves[0]).status).toBe('pendingUnknown');
    expect(readStoredState(saves[1]).status).toBe('pendingUnknown');

    const record = stored();
    expect(record).toBe(result.accountAssetState);
    expect(record.leafIndex).toBe(event.leafIndex.toString());
    expect(record.pendingUnknown).toBeUndefined();

    // Reload from the persisted bytes.
    const state = restoreAccountAssetState(record.stateBytes);
    try {
      expect(state.balance()).toBe(expectedBalance);
      expect(state.leafIndex()).toBe(event.leafIndex);
      expect(state.commitment()).toBe(event.commitment);
      expect(state.hasPendingState()).toBe(false);
    } finally {
      state.free();
    }
  };

  it('mints 1_000_000 and commits the state with the event', async () => {
    await mintAndCheck(1_000_000n, 1_000_000n);
    const details = await api.query.confidentialAssets.details(assetId);
    expect(details.unwrap().totalSupply.toBigInt()).toBe(1_000_000n);
  }, 180_000);

  it('mints 5 more from the reloaded state', async () => {
    await mintAndCheck(5n, 1_000_005n);
  }, 180_000);

  it('refuses to mint from a state whose last outcome is unknown, before any proof', async () => {
    const before = stored();
    const submitTransaction = vi.fn();
    const onGeneratingProof = vi.fn();
    await expect(
      mintConfidentialAsset({
        did,
        amount: 1n,
        record: { ...before, pendingUnknown: true },
        polkadotApi: api,
        dart: createDirectDart(keys),
        submitTransaction,
        persistState,
        onGeneratingProof,
      }),
    ).rejects.toBeInstanceOf(StateNotSpendableError);
    expect(onGeneratingProof).not.toHaveBeenCalled();
    expect(submitTransaction).not.toHaveBeenCalled();
    expect(stored()).toBe(before);
  }, 60_000);

  it('mints into a frozen asset', async () => {
    await sendAs(
      api,
      issuer,
      api.tx.confidentialAssets.setAssetFrozen(assetId, true),
    );
    try {
      expect(
        (await api.query.confidentialAssets.assetFrozen(assetId)).isSome,
      ).toBe(true);
      // The chain refuses new settlements for a frozen asset, but not minting.
      await mintAndCheck(7n, 1_000_012n);
    } finally {
      await sendAs(
        api,
        issuer,
        api.tx.confidentialAssets.setAssetFrozen(assetId, false),
      );
    }
    expect(
      (await api.query.confidentialAssets.assetFrozen(assetId)).isNone,
    ).toBe(true);
  }, 240_000);

  it('maps a createAsset without the AssetCreator claim to MissingRoleClaimError', async () => {
    await expect(
      createConfidentialAsset({
        name: `no claim ${Date.now()}`,
        symbol: 'NOCLM',
        decimals: 0,
        metadata: { assetType: 'Equity' },
        mediators: [],
        auditors: [publicKeysOf(keys).encryptionPublicKey],
        polkadotApi: api,
        submitTransaction: submitterFor(api, outsider.pair),
      }),
    ).rejects.toBeInstanceOf(MissingRoleClaimError);
  }, 180_000);
});
