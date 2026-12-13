/**
 * The setup shared by the one-asset settlement chain tests (settlement*.chain.test.ts): an
 * issuer (the sender), a receiver and a mediator, and optionally an auditor, from this file's
 * pool slot, each with new DART keys registered to its identity. The issuer creates an asset
 * whose mediator is the mediator's key (and auditor the auditor's), the sender and receiver
 * register for it, and the issuer mints `MINTED` to its own account.
 *
 * Call it inside the file's `describe`: it registers that describe's `beforeAll`/`afterAll`.
 * The parties and helpers it returns are stable objects, filled in by `beforeAll`.
 */

import { readAssetState } from '@/dev/chain/assets';
import type { TransactionResult } from '@/services/transaction/types';
import type { KeyringPair } from '@/test/chain';
import {
  connectDevChain,
  createTestAsset,
  newDartKeys,
  registerDartAccount,
  submitterFor,
  takeSlot,
} from '@/test/chain';
import { publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import type { AccountKeys } from '@polymesh/dart-wasm';
import { afterAll, beforeAll, expect } from 'vitest';
import type { LegStateProofKind } from '../../dartApi';
import { createDirectDart } from '../../dartDirect';
import { assertSpendable, restoreAccountAssetState } from '../../helpers';
import { mintConfidentialAsset } from '../../mintAsset';
import { registerConfidentialAsset } from '../../registerAsset';
import {
  LegProofRefusedError,
  affirmSettlementMediator,
  createSettlement,
  runLegStateProof,
} from '../../settlement';

export const MINTED = 1_000n;

export interface Party {
  pair: KeyringPair;
  did: string;
  keys: AccountKeys;
  store: Map<string, AccountAssetStateRecord>;
}

export interface OneAssetSettlementOptions {
  name: string;
  symbol: string;
  /** Add an auditor party, and its key as the asset's auditor. */
  withAuditor?: boolean;
}

export function oneAssetSettlementFixture(options: OneAssetSettlementOptions) {
  const ctx = {} as { api: ApiPromise; assetId: number };
  const sender = {} as Party; // the issuer
  const receiver = {} as Party;
  const mediator = {} as Party;
  const auditor = {} as Party; // filled only with `withAuditor`

  const persistFor = (p: Party) => (record: AccountAssetStateRecord) => {
    p.store.set(record.assetId, record);
  };
  const stored = (p: Party) => {
    const record = p.store.get(String(ctx.assetId));
    if (!record) throw new Error('no stored state');
    return record;
  };
  const stateOfRecord = (record: AccountAssetStateRecord) => {
    const state = restoreAccountAssetState(record.stateBytes);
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
  const stateOf = (p: Party) => stateOfRecord(stored(p));
  /** Service parameters, with a submitter that counts what it sends (`sent`). */
  const legParams = (p: Party, settlementId: string, amount?: bigint) => {
    const submit = submitterFor(ctx.api, p.pair);
    const params = {
      settlementId,
      legId: 0,
      assetId: String(ctx.assetId),
      amount,
      record: stored(p),
      polkadotApi: ctx.api,
      dart: createDirectDart(p.keys),
      submitTransaction: (args: Parameters<typeof submit>[0]) => {
        params.sent += 1;
        return submit(args);
      },
      persistState: persistFor(p),
      sent: 0,
    };
    return params;
  };
  const expectSpendable = (p: Party, leafIndex: string | null) => {
    const record = stored(p);
    expect(record.leafIndex).toBe(leafIndex);
    expect(record.pendingUnknown).toBeUndefined();
    expect(record.stale).toBeUndefined();
    const state = restoreAccountAssetState(record.stateBytes);
    try {
      expect(state.hasPendingState()).toBe(false);
      expect(() => assertSpendable(record, state)).not.toThrow();
    } finally {
      state.free();
    }
  };
  /** Creates a one-leg settlement from the sender to the receiver. */
  const settle = async (amount: bigint, memo: string) => {
    const { api, assetId } = ctx;
    const { state: assetState } = await readAssetState(api, assetId);
    const senderKeys = sender.keys.publicKeys();
    const receiverKeys = receiver.keys.publicKeys();
    try {
      return await createSettlement({
        legs: [
          {
            amount,
            senderPublicKeys: senderKeys,
            receiverPublicKeys: receiverKeys,
            assetState,
          },
        ],
        memo,
        polkadotApi: api,
        dart: createDirectDart(sender.keys),
        submitTransaction: submitterFor(api, sender.pair),
      });
    } finally {
      assetState.free();
      senderKeys.free();
      receiverKeys.free();
    }
  };
  const mediate = (settlementId: string, amount: bigint) =>
    affirmSettlementMediator({
      settlementId,
      legId: 0,
      assetId: String(ctx.assetId),
      amount,
      accept: true,
      polkadotApi: ctx.api,
      dart: createDirectDart(mediator.keys),
      submitTransaction: submitterFor(ctx.api, mediator.pair),
    });
  const settlementStatus = async (settlementId: string) =>
    (await ctx.api.query.confidentialAssets.settlementState(settlementId))
      .unwrapOr(undefined)
      ?.type.toString();
  const legStatus = async (
    settlementId: string,
    party: 'Sender' | 'Receiver',
  ) =>
    (
      await ctx.api.query.confidentialAssets.legAffirmationStatus(
        settlementId,
        0,
        party,
      )
    )
      .unwrapOr(undefined)
      ?.type.toString();
  const accountStateUpdatedCount = (result: TransactionResult) =>
    result.events.filter(({ event }) =>
      ctx.api.events.confidentialAssets.AccountStateUpdated.is(event),
    ).length;
  const refusalOf = async (
    kind: LegStateProofKind,
    p: Party,
    settlementId: string,
    amount: bigint,
  ) => {
    const err = await runLegStateProof(
      kind,
      legParams(p, settlementId, amount),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LegProofRefusedError);
    return (err as LegProofRefusedError).dispatchError;
  };

  const parties = () =>
    options.withAuditor
      ? [sender, receiver, mediator, auditor]
      : [sender, receiver, mediator];

  beforeAll(async () => {
    const api = await connectDevChain();
    ctx.api = api;
    const slot = await takeSlot();
    // Registering keys binds them to the signer's identity, so each party signs its own.
    for (const [party, member] of [
      [sender, slot.issuer],
      [receiver, slot.receiver],
      [mediator, slot.mediator],
      [auditor, slot.auditor],
    ] as const) {
      Object.assign(party, {
        pair: member.pair,
        did: member.did,
        keys: newDartKeys(),
        store: new Map(),
      });
    }
    // Different signers: their registrations go into the same block.
    await Promise.all(
      parties().map((p) => registerDartAccount(api, p.pair, p.did, p.keys)),
    );

    const mediatorKeys = publicKeysOf(mediator.keys);
    // The issuer signs: the asset's owner is the signer's identity (with AssetCreator).
    ctx.assetId = await createTestAsset(api, sender.pair, {
      name: `${options.name} ${Date.now()}`,
      symbol: options.symbol,
      mediators: new Map([
        [mediatorKeys.accountPublicKey, mediatorKeys.encryptionPublicKey],
      ]),
      auditors: options.withAuditor
        ? [publicKeysOf(auditor.keys).encryptionPublicKey]
        : [],
    });

    // Registering for an asset and minting need the account's own identity as signer.
    await Promise.all(
      [sender, receiver].map((p) =>
        registerConfidentialAsset({
          assetId: ctx.assetId,
          did: p.did,
          polkadotApi: api,
          dart: createDirectDart(p.keys),
          submitTransaction: submitterFor(api, p.pair),
          persistState: persistFor(p),
        }),
      ),
    );
    await mintConfidentialAsset({
      did: sender.did,
      amount: MINTED,
      record: stored(sender),
      polkadotApi: api,
      dart: createDirectDart(sender.keys),
      submitTransaction: submitterFor(api, sender.pair),
      persistState: persistFor(sender),
    });
  }, 600_000);

  afterAll(async () => {
    for (const p of [sender, receiver, mediator, auditor]) p.keys?.clear();
    await ctx.api?.disconnect();
  });

  return {
    ctx,
    sender,
    receiver,
    mediator,
    auditor,
    persistFor,
    stored,
    stateOf,
    stateOfRecord,
    legParams,
    expectSpendable,
    settle,
    mediate,
    settlementStatus,
    legStatus,
    accountStateUpdatedCount,
    refusalOf,
  };
}
