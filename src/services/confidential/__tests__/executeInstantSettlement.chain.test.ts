// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// Instant settlements: `executeInstantSettlement` creates a one-leg transfer and settles it in
// one transaction, every proof built for the signing account. An issuer (the sender), a
// receiver and one mediator (fixtures/oneAssetSettlement.ts); this device holds all three keys.
import { readAssetState } from '@/dev/chain/assets';
import type { TransactionResult } from '@/services/transaction/types';
import type { KeyringPair, SlotMember } from '@/test/chain';
import { submitterFor, takeSlot } from '@/test/chain';
import { publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDirectDart } from '../dartDirect';
import { restoreAccountAssetState } from '../helpers';
import type {
  ExecuteInstantSettlementParams,
  InstantSettlementLeg,
  WithKeys,
} from '../settlement';
import {
  InstantSettlementRefusedError,
  claimAssets,
  executeInstantSettlement,
  updateSenderCounter,
} from '../settlement';
import { StateNotSpendableError } from '../stateErrors';
import type { Party } from './fixtures/oneAssetSettlement';
import {
  MINTED,
  oneAssetSettlementFixture,
} from './fixtures/oneAssetSettlement';

describe('instant settlements on the dev chain', () => {
  const f = oneAssetSettlementFixture({
    name: 'instant settle',
    symbol: 'BTWOA',
  });
  const { sender, receiver, mediator, stored, stateOf, legParams } = f;
  let api: ApiPromise;
  let fee: SlotMember;
  beforeAll(async () => {
    ({ api } = f.ctx);
    fee = (await takeSlot()).fee;
  });

  const accountOf = (p: Party) => publicKeysOf(p.keys).accountPublicKey;
  const all = () => [sender, receiver, mediator];
  const partyOf = (account: string) => {
    const found = all().find((p) => accountOf(p) === account.toLowerCase());
    if (!found) throw new Error(`no party for ${account}`);
    return found;
  };

  /**
   * The parameters of an instant settlement of `amount` from `from` to `to`, its proofs built
   * for `builtFor` and signed by `signWith`. `sent` counts the transactions it sent.
   */
  const instant = async (
    from: Party,
    to: Party,
    amount: bigint,
    opts: {
      builtFor: KeyringPair;
      signWith: KeyringPair;
      memo?: string;
      readState?: ExecuteInstantSettlementParams['readState'];
      submit?: ExecuteInstantSettlementParams['submitTransaction'];
    },
  ) => {
    const { assetId } = f.ctx;
    const { state: assetState } = await readAssetState(api, assetId);
    const leg: InstantSettlementLeg = {
      amount,
      senderPublicKeys: from.keys.publicKeys(),
      receiverPublicKeys: to.keys.publicKeys(),
      assetState,
      mediatorAccountKeys: [accountOf(mediator)],
    };
    const submit = submitterFor(api, opts.signWith);
    const withKeysCalls: string[] = [];
    const withKeys: WithKeys = (account, op) => {
      withKeysCalls.push(account);
      return op(createDirectDart(partyOf(account).keys));
    };
    const params = {
      legs: [leg],
      memo: opts.memo,
      submitter: opts.builtFor.address,
      polkadotApi: api,
      dart: createDirectDart(sender.keys),
      withKeys,
      withKeysCalls,
      submitTransaction:
        opts.submit ??
        ((args: Parameters<typeof submit>[0]) => {
          params.sent += 1;
          return submit(args);
        }),
      readState:
        opts.readState ??
        ((account: string, asset: string) =>
          partyOf(account).store.get(asset) ?? null),
      persistState: (record: AccountAssetStateRecord) =>
        partyOf(record.accountPublicKey).store.set(record.assetId, record),
      sent: 0,
      free: () => {
        leg.senderPublicKeys.free();
        leg.receiverPublicKeys.free();
        assetState.free();
      },
    };
    return params;
  };

  /** Runs `executeInstantSettlement` with `params`, freeing its key objects afterwards. */
  const run = async (params: Awaited<ReturnType<typeof instant>>) => {
    try {
      return await executeInstantSettlement(params);
    } finally {
      params.free();
    }
  };

  const confidentialEvents = (result: TransactionResult) =>
    result.events
      .filter(({ event }) => event.section === 'confidentialAssets')
      .map(({ event }) => event.method);
  const accountStateUpdates = (result: TransactionResult) =>
    result.events
      .map(({ event }) => event)
      .filter((event) =>
        api.events.confidentialAssets.AccountStateUpdated.is(event),
      )
      .map((event) => {
        const action = (
          event as unknown as {
            data: {
              updateAction: {
                type: string;
                asInstantSenderAffirmation: {
                  legRef: {
                    settlement: { toHex(): string };
                    legId: { toNumber(): number };
                  };
                };
                asInstantReceiverAffirmation: {
                  legRef: {
                    settlement: { toHex(): string };
                    legId: { toNumber(): number };
                  };
                };
              };
              leafIndex: { toString(): string };
              accountCommitment: { toHex(): string };
            };
          }
        ).data;
        const kind = action.updateAction.type;
        const inner =
          kind === 'InstantSenderAffirmation'
            ? action.updateAction.asInstantSenderAffirmation
            : action.updateAction.asInstantReceiverAffirmation;
        return {
          kind,
          settlement: inner.legRef.settlement.toHex(),
          legId: inner.legRef.legId.toNumber(),
          leafIndex: action.leafIndex.toString(),
          commitment: action.accountCommitment.toHex(),
        };
      });

  /** Each party's committed record matches its own event, and is spendable. */
  const expectCommitted = (
    result: Awaited<ReturnType<typeof executeInstantSettlement>>,
  ) => {
    const updates = accountStateUpdates(result);
    for (const party of result.parties) {
      expect(party.status).toBe('committed');
      const event = updates.find(
        (u) =>
          u.kind ===
            (party.role === 'sender'
              ? 'InstantSenderAffirmation'
              : 'InstantReceiverAffirmation') && u.legId === party.legId,
      )!;
      expect(event).toBeDefined();
      const p = partyOf(party.accountPublicKey);
      const record = p.store.get(party.assetId)!;
      expect(record.leafIndex).toBe(event.leafIndex);
      expect(party.leafIndex).toBe(event.leafIndex);
      const state = restoreAccountAssetState(record.stateBytes);
      try {
        expect(state.commitment()).toBe(event.commitment);
        expect(state.hasPendingState()).toBe(false);
      } finally {
        state.free();
      }
      expect(record.pendingUnknown).toBeUndefined();
      expect(record.stale).toBeUndefined();
    }
  };

  it('creates and settles a one-leg transfer in one transaction', async () => {
    const senderBefore = stateOf(sender);
    const receiverBefore = stateOf(receiver);
    expect(senderBefore.balance).toBe(MINTED);
    const params = await instant(sender, receiver, 100n, {
      builtFor: sender.pair,
      signWith: sender.pair,
      memo: 'instant',
    });
    const result = await run(params);
    const ref = result.settlementId;
    expect(params.sent).toBe(1);
    expect(result.submitter).toBe(sender.pair.address);
    expect(result.memo).toBe('instant');

    // Exactly two AccountStateUpdated: the sender's and the receiver's, each by its leg.
    const updates = accountStateUpdates(result);
    expect(updates.map((u) => [u.kind, u.settlement, u.legId]).sort()).toEqual(
      [
        ['InstantReceiverAffirmation', ref, 0],
        ['InstantSenderAffirmation', ref, 0],
      ].sort(),
    );
    expectCommitted(result);
    expect(stateOf(sender)).toEqual({
      balance: senderBefore.balance - 100n,
      counter: 0,
      pending: false,
    });
    expect(stateOf(receiver)).toEqual({
      balance: receiverBefore.balance + 100n,
      counter: 0,
      pending: false,
    });
    expect(result.parties.map((p) => [p.role, p.balance])).toEqual([
      ['sender', senderBefore.balance - 100n],
      ['receiver', receiverBefore.balance + 100n],
    ]);

    // Open questions 1 and 2: what the chain keeps of the settlement, and what it emits.
    const status = (
      await api.query.confidentialAssets.settlementState(ref)
    ).unwrapOr(undefined);
    const pendingAffirmations = (
      await api.query.confidentialAssets.settlementPendingAffirmations(ref)
    ).toNumber();
    const legStatus = async (party: 'Sender' | 'Receiver') =>
      (await api.query.confidentialAssets.legAffirmationStatus(ref, 0, party))
        .unwrapOr(undefined)
        ?.type.toString();
    const legs = await api.query.confidentialAssets.settlementLegs.entries(ref);
    const pinned = {
      settlementState: status?.type.toString(),
      settlementPendingAffirmations: pendingAffirmations,
      senderLegStatus: await legStatus('Sender'),
      receiverLegStatus: await legStatus('Receiver'),
      settlementLegs: legs.length,
      events: confidentialEvents(result),
    };
    console.log(
      '[instant settlement pin] after executeInstantSettlement',
      JSON.stringify(pinned),
    );
    expect(pinned).toEqual(PINNED_AFTER_INSTANT);

    // Nothing follows: no claim and no counter update is built or sent.
    const claim = legParams(receiver, ref);
    const claimErr = await claimAssets(claim).catch((e: unknown) => e);
    const update = legParams(sender, ref);
    const updateErr = await updateSenderCounter(update).catch(
      (e: unknown) => e,
    );
    console.log(
      '[instant settlement pin] claim / counter update after an instant settlement',
      String((claimErr as Error)?.message),
      (claimErr as { code?: string })?.code,
      '/',
      String((updateErr as Error)?.message),
      (updateErr as { code?: string })?.code,
    );
    // Pinned: the leg is pruned, so each fails reading it, before any proof.
    expect(claimErr).toBeInstanceOf(Error);
    expect((claimErr as Error).message).toMatch(/^Settlement leg not found/);
    expect(updateErr).toBeInstanceOf(Error);
    expect((updateErr as Error).message).toMatch(/^Settlement leg not found/);
    expect(claim.sent).toBe(0);
    expect(update.sent).toBe(0);
  }, 300_000);

  it('an account that is no party can submit it', async () => {
    const senderBefore = stateOf(sender);
    const receiverBefore = stateOf(receiver);
    // The receiver sends back, spending the leaf the first test committed.
    const params = await instant(receiver, sender, 40n, {
      builtFor: fee.pair,
      signWith: fee.pair,
    });
    const result = await run(params);
    expect(params.sent).toBe(1);
    expect(accountStateUpdates(result)).toHaveLength(2);
    expectCommitted(result);
    // The public record (`result.chainRecord`): signed and paid by the non-party; one matched update per party;
    // two proofs per leg plus one per mediator.
    const record = result.chainRecord;
    expect(record.envelope.signer).toBe(fee.pair.address);
    expect(record.envelope.fee?.payer).toBe(fee.pair.address);
    expect(record.updates).toHaveLength(2);
    expect(record.updates.every((u) => u.matches === true)).toBe(true);
    expect(record.proof?.count).toBe(2 * 1 + 1);
    expect(record.details).toMatchObject({
      call: 'executeInstantSettlement',
      settlementId: result.settlementId,
      mediatorAcceptances: 1,
    });
    for (const u of record.updates) {
      const leaf = await api.query.confidentialAssets.accountLeaves(
        u.event!.leafIndex,
      );
      expect(leaf.unwrap().toHex()).toBe(u.proofCommitment);
    }
    expect(stateOf(receiver).balance).toBe(receiverBefore.balance - 40n);
    expect(stateOf(sender).balance).toBe(senderBefore.balance + 40n);
  }, 300_000);

  it('the chain refuses a bundle signed by another account, and every pending update is discarded', async () => {
    const before = new Map(
      [sender, receiver].map((p) => [p, { ...stored(p) }] as const),
    );
    const params = await instant(sender, receiver, 10n, {
      builtFor: sender.pair,
      signWith: receiver.pair,
    });
    const err = await run(params).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstantSettlementRefusedError);
    const refused = err as InstantSettlementRefusedError;
    expect(refused.dispatchError).toBe('InvalidProof');
    expect(refused.staleParties).toEqual([]);
    expect(params.sent).toBe(1);
    expect(
      (
        await api.query.confidentialAssets.settlementState(
          refused.settlementRef,
        )
      ).isNone,
    ).toBe(true);
    for (const [p, record] of before) {
      const now = stored(p);
      expect(now.leafIndex).toBe(record.leafIndex);
      expect(stateOf(p)).toEqual({ ...stateOfRecord(record), pending: false });
      expect(now.pendingUnknown).toBeUndefined();
      expect(now.stale).toBeUndefined();
      f.expectSpendable(p, record.leafIndex);
    }

    // The same transfer, built for and signed by the sender, settles from those states.
    const retry = await instant(sender, receiver, 10n, {
      builtFor: sender.pair,
      signWith: sender.pair,
    });
    const result = await run(retry);
    expectCommitted(result);
    expect(stateOf(sender).balance).toBe(
      stateOfRecord(before.get(sender)!).balance - 10n,
    );
  }, 300_000);

  it("nothing is built or sent when a party's state can't be spent", async () => {
    const senderBefore = { ...stored(sender) };
    const flagged = { ...stored(receiver), pendingUnknown: true };
    const params = await instant(sender, receiver, 5n, {
      builtFor: sender.pair,
      signWith: sender.pair,
      // A copied store: the receiver's record is flagged there only.
      readState: (account, asset) =>
        partyOf(account) === receiver
          ? flagged
          : (partyOf(account).store.get(asset) ?? null),
    });
    await expect(run(params)).rejects.toBeInstanceOf(StateNotSpendableError);
    expect(params.withKeysCalls).toEqual([]);
    expect(params.sent).toBe(0);
    expect(stored(sender)).toEqual(senderBefore);
  }, 300_000);

  it('a refused bundle whose signer never signs leaves every state as it was', async () => {
    const before = new Map(
      [sender, receiver].map((p) => [p, { ...stored(p) }] as const),
    );
    const guard = new Error('The signing account changed');
    const params = await instant(sender, receiver, 5n, {
      builtFor: sender.pair,
      signWith: sender.pair,
      submit: async () => {
        throw guard;
      },
    });
    await expect(run(params)).rejects.toBe(guard);
    for (const [p, record] of before) {
      expect({ ...stored(p), updatedAt: 0 }).toEqual({
        ...record,
        updatedAt: 0,
      });
      f.expectSpendable(p, record.leafIndex);
    }
  }, 300_000);

  const stateOfRecord = f.stateOfRecord;
  // Pinned on the dev chain (open questions 1 and 2): the settlement is finalized at once and
  // its legs and leg statuses are pruned; the events are those of a created settlement whose
  // every party affirmed, with one AccountStateUpdated per sender and receiver.
  const PINNED_AFTER_INSTANT = {
    settlementState: 'Finalized',
    settlementPendingAffirmations: 0,
    senderLegStatus: undefined,
    receiverLegStatus: undefined,
    settlementLegs: 0,
    events: [
      'SettlementCreated',
      'MediatorAffirmed',
      'AccountStateLeafInserted',
      'AccountStateUpdated',
      'SenderAffirmed',
      'SenderCounterUpdated',
      'SettlementStatusUpdated',
      'SettlementStatusUpdated',
      'AccountStateLeafInserted',
      'AccountStateUpdated',
      'ReceiverAffirmed',
      'ReceiverClaimed',
    ],
  };
});
