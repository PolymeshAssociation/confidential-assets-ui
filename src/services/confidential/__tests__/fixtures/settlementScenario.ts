/**
 * The setup shared by the settlement scenario chain tests (settlementScenarios and
 * settlementTwoAssets): a sender (the issuer) and a receiver that are accounts 0 and 1 of one
 * mnemonic, and a third party ("auditor") that is account 0 of another, each registered to its
 * own identity from this file's pool slot. The sender creates asset X (mediators: the receiver
 * and the auditor) and asset Y (mediator: the receiver; auditor: the auditor), the account tree
 * is padded past one leaf group, the sender and receiver register for both, and the sender
 * mints `MINT_X` and `MINT_Y`.
 *
 * Call it inside the file's `describe`: it registers that describe's `beforeAll`/`afterAll`.
 * The parties and helpers it returns are stable objects, filled in by `beforeAll`.
 */

import { readAssetState } from '@/dev/chain/assets';
import type { KeyringPair } from '@/test/chain';
import {
  connectDevChain,
  createTestAsset,
  ensureAccountLeaves,
  registerDartAccount,
  submitterFor,
  takeSlot,
} from '@/test/chain';
import { keysFromMnemonic, newMnemonic, publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import type { AccountKeys } from '@polymesh/dart-wasm';
import { afterAll, beforeAll } from 'vitest';
import { createDirectDart } from '../../dartDirect';
import { restoreAccountAssetState } from '../../helpers';
import { mintConfidentialAsset } from '../../mintAsset';
import { registerConfidentialAsset } from '../../registerAsset';
import { affirmSettlementMediator, createSettlement } from '../../settlement';

export const MINT_X = 1_000n;
export const MINT_Y = 500n;
/** Leaves per group at tree height 2 (`AccountLeafPathBuilder`): index 64 starts the second. */
export const LEAF_GROUP = 64n;

export interface Party {
  pair: KeyringPair;
  did: string;
  keys: AccountKeys;
  /** Saved account states by asset ID. */
  store: Map<string, AccountAssetStateRecord>;
}

export function settlementScenarioFixture() {
  const ctx = {} as {
    api: ApiPromise;
    mnemonic1: string;
    assetX: number;
    /** Created after X: the newest asset when it was created. */
    assetY: number;
    leafCount: number;
  };
  const sender = {} as Party; // mnemonic 1, account 0; the issuer
  const receiver = {} as Party; // mnemonic 1, account 1; mediator of both assets
  const auditor = {} as Party; // mnemonic 2, account 0; mediator of X, auditor of Y

  const persistFor = (p: Party) => (record: AccountAssetStateRecord) => {
    p.store.set(record.assetId, record);
  };
  const stored = (p: Party, assetId: number) => {
    const record = p.store.get(String(assetId));
    if (!record) throw new Error(`no stored state for asset ${assetId}`);
    return record;
  };
  const stateOf = (p: Party, assetId: number) => {
    const state = restoreAccountAssetState(stored(p, assetId).stateBytes);
    try {
      return {
        balance: state.balance(),
        counter: state.counter(),
        pending: state.hasPendingState(),
      };
    } finally {
      state.free();
    }
  };
  const legParams = (
    p: Party,
    settlementId: string,
    legId: number,
    assetId: number,
    amount?: bigint,
  ) => ({
    settlementId,
    legId,
    assetId: String(assetId),
    amount,
    record: stored(p, assetId),
    polkadotApi: ctx.api,
    dart: createDirectDart(p.keys),
    submitTransaction: submitterFor(ctx.api, p.pair),
    persistState: persistFor(p),
  });
  const mediate = (
    p: Party,
    settlementId: string,
    legId: number,
    assetId: number,
    amount: bigint,
  ) =>
    affirmSettlementMediator({
      settlementId,
      legId,
      assetId: String(assetId),
      amount,
      accept: true,
      polkadotApi: ctx.api,
      dart: createDirectDart(p.keys),
      submitTransaction: submitterFor(ctx.api, p.pair),
    });
  const assetStateOf = async (assetId: number) =>
    (await readAssetState(ctx.api, assetId)).state;
  /** Creates a settlement from the sender to the receiver, one leg per `[assetId, amount]`. */
  const settle = async (legs: [number, bigint][], memo: string) => {
    const owned: { free(): void }[] = [];
    try {
      const legInputs = [];
      for (const [assetId, amount] of legs) {
        const assetState = await assetStateOf(assetId);
        const senderPublicKeys = sender.keys.publicKeys();
        const receiverPublicKeys = receiver.keys.publicKeys();
        owned.push(assetState, senderPublicKeys, receiverPublicKeys);
        legInputs.push({
          amount,
          senderPublicKeys,
          receiverPublicKeys,
          assetState,
        });
      }
      return await createSettlement({
        legs: legInputs,
        memo,
        polkadotApi: ctx.api,
        dart: createDirectDart(sender.keys),
        submitTransaction: submitterFor(ctx.api, sender.pair),
      });
    } finally {
      for (const o of owned) o.free();
    }
  };
  const settlementStatus = async (settlementId: string) =>
    (await ctx.api.query.confidentialAssets.settlementState(settlementId))
      .unwrapOr(undefined)
      ?.type.toString();
  const mediatorStatus = async (
    settlementId: string,
    legId: number,
    index: number,
  ) =>
    (
      await ctx.api.query.confidentialAssets.legAffirmationStatus(
        settlementId,
        legId,
        { Mediator: index },
      )
    )
      .unwrapOr(undefined)
      ?.type.toString();

  beforeAll(async () => {
    const api = await connectDevChain();
    ctx.api = api;
    const slot = await takeSlot();
    ctx.mnemonic1 = newMnemonic();
    // The receiver and the auditor are mediators: their identities hold the Mediator claim.
    for (const [party, member, keys] of [
      [sender, slot.issuer, keysFromMnemonic(ctx.mnemonic1, 0)],
      [receiver, slot.receiver, keysFromMnemonic(ctx.mnemonic1, 1)],
      [auditor, slot.mediator, keysFromMnemonic(newMnemonic(), 0)],
    ] as const) {
      Object.assign(party, {
        pair: member.pair,
        did: member.did,
        keys,
        store: new Map(),
      });
    }
    // Each registers its own keys (bound to the signer's identity), in the same block.
    await Promise.all(
      [sender, receiver, auditor].map((p) =>
        registerDartAccount(api, p.pair, p.did, p.keys),
      ),
    );

    const receiverKeys = publicKeysOf(receiver.keys);
    const auditorKeys = publicKeysOf(auditor.keys);
    ctx.assetX = await createTestAsset(api, sender.pair, {
      name: `asset X ${Date.now()}`,
      symbol: 'ANINEX',
      mediators: new Map([
        [receiverKeys.accountPublicKey, receiverKeys.encryptionPublicKey],
        [auditorKeys.accountPublicKey, auditorKeys.encryptionPublicKey],
      ]),
    });
    ctx.assetY = await createTestAsset(api, sender.pair, {
      name: `asset Y ${Date.now()}`,
      symbol: 'ANINEY',
      mediators: new Map([
        [receiverKeys.accountPublicKey, receiverKeys.encryptionPublicKey],
      ]),
      auditors: [auditorKeys.encryptionPublicKey],
    });

    // More than one leaf group, so the parties' leaves are at index 64 or more. The padding
    // keys go to the slot's no-claim identity, which signs for them.
    ctx.leafCount = await ensureAccountLeaves(
      api,
      slot.fee,
      ctx.assetX,
      Number(LEAF_GROUP) + 2,
    );

    // Registering and minting need the account's own identity as signer: the sender and the
    // receiver register in parallel, one asset after the other.
    for (const assetId of [ctx.assetX, ctx.assetY]) {
      await Promise.all(
        [sender, receiver].map((p) =>
          registerConfidentialAsset({
            assetId,
            did: p.did,
            polkadotApi: api,
            dart: createDirectDart(p.keys),
            submitTransaction: submitterFor(api, p.pair),
            persistState: persistFor(p),
          }),
        ),
      );
    }
    for (const [assetId, amount] of [
      [ctx.assetX, MINT_X],
      [ctx.assetY, MINT_Y],
    ] as const) {
      await mintConfidentialAsset({
        did: sender.did,
        amount,
        record: stored(sender, assetId),
        polkadotApi: api,
        dart: createDirectDart(sender.keys),
        submitTransaction: submitterFor(api, sender.pair),
        persistState: persistFor(sender),
      });
    }
  }, 900_000);

  afterAll(async () => {
    for (const p of [sender, receiver, auditor]) p.keys?.clear();
    await ctx.api?.disconnect();
  });

  return {
    ctx,
    sender,
    receiver,
    auditor,
    persistFor,
    stored,
    stateOf,
    legParams,
    mediate,
    settle,
    settlementStatus,
    mediatorStatus,
  };
}
