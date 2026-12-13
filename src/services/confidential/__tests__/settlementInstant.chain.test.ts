// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// Instant affirmations and reverts by both parties (split from instantAndRevert.chain.test.ts).
// An issuer (the sender) creates an asset with one mediator, so "every other party, mediators
// included" is exercised, and mints to its own account (fixtures/oneAssetSettlement.ts).
// Through the settlement services, the last pending affirmation, made instantly by the
// receiver or the sender, executes the settlement with no claim or counter update for that
// party; the other party finishes its side the ordinary way.
import type { ApiPromise } from '@polkadot/api';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  affirmSettlementInstantReceiver,
  affirmSettlementInstantSender,
  affirmSettlementReceiver,
  affirmSettlementSender,
  claimAssets,
  queryInstantAffirmability,
  updateSenderCounter,
} from '../settlement';
import { oneAssetSettlementFixture } from './fixtures/oneAssetSettlement';

describe('instant affirmations on the dev chain', () => {
  const f = oneAssetSettlementFixture({
    name: 'instant test',
    symbol: 'BTHREE',
  });
  const {
    sender,
    receiver,
    stored,
    stateOf,
    legParams,
    mediate,
    settlementStatus,
    legStatus,
    accountStateUpdatedCount,
  } = f;
  let api: ApiPromise;
  beforeAll(() => {
    ({ api } = f.ctx);
  });
  const settle = async (amount: bigint, memo: string) =>
    (await f.settle(amount, memo)).settlementId;

  it('an instant receiver affirmation, the last one, settles the transfer with no claim', async () => {
    const id = await settle(100n, 'instant receiver');
    await affirmSettlementSender(legParams(sender, id, 100n));
    await mediate(id, 100n);
    const senderAfterAffirm = stateOf(sender);

    const check = await queryInstantAffirmability(api, id, 0, 'Receiver');
    expect(check).toMatchObject({ ok: true });

    const before = stateOf(receiver);
    const result = await affirmSettlementInstantReceiver(
      legParams(receiver, id, 100n),
    );
    expect(await settlementStatus(id)).toBe('Executed');
    expect(stateOf(receiver)).toEqual({
      balance: before.balance + 100n,
      counter: before.counter,
      pending: false,
    });
    expect(stored(receiver).pendingUnknown).toBeUndefined();
    expect(stored(receiver).stale).toBeUndefined();
    // Pinned: one AccountStateUpdated, the signer's, and the leg is finished for the receiver.
    expect(accountStateUpdatedCount(result)).toBe(1);
    expect(result.chainRecord.envelope.call).toBe('instantReceiverAffirmation');
    expect(result.chainRecord.updates[0].event?.leafIndex).toBe(
      stored(receiver).leafIndex,
    );
    expect(result.chainRecord.updates[0].matches).toBe(true);
    expect(await legStatus(id, 'Receiver')).toBe('Finalized');

    // No claim follows: with counter 0 the library refuses to build one; nothing is sent.
    expect(before.counter).toBe(0);
    const claim = legParams(receiver, id);
    await expect(claimAssets(claim)).rejects.toMatchObject({
      code: 'ProofFailed',
    });
    expect(claim.sent).toBe(0);

    // The sender finishes its side the ordinary way.
    await updateSenderCounter(legParams(sender, id));
    expect(stateOf(sender)).toEqual({
      balance: senderAfterAffirm.balance,
      counter: 0,
      pending: false,
    });
  }, 300_000);

  it('an instant sender affirmation, the last one, settles the transfer with no counter update', async () => {
    const id = await settle(50n, 'instant sender');
    await affirmSettlementReceiver(legParams(receiver, id, 50n));
    await mediate(id, 50n);

    const before = stateOf(sender);
    const result = await affirmSettlementInstantSender(
      legParams(sender, id, 50n),
    );
    expect(await settlementStatus(id)).toBe('Executed');
    expect(stateOf(sender)).toEqual({
      balance: before.balance - 50n,
      counter: before.counter,
      pending: false,
    });
    expect(accountStateUpdatedCount(result)).toBe(1);
    expect(await legStatus(id, 'Sender')).toBe('Finalized');

    expect(before.counter).toBe(0);
    const update = legParams(sender, id);
    await expect(updateSenderCounter(update)).rejects.toMatchObject({
      code: 'ProofFailed',
    });
    expect(update.sent).toBe(0);

    const receiverBefore = stateOf(receiver);
    await claimAssets(legParams(receiver, id));
    expect(stateOf(receiver)).toEqual({
      balance: receiverBefore.balance + 50n,
      counter: 0,
      pending: false,
    });
  }, 300_000);
});
