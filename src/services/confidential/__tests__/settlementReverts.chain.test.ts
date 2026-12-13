// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// Instant affirmations and reverts by both parties (split from instantAndRevert.chain.test.ts).
// An issuer (the sender) creates an asset with one mediator, so "every other party, mediators
// included" is exercised, and mints to its own account (fixtures/oneAssetSettlement.ts).
// Through the settlement services, a revert by either party rejects a pending settlement, and
// the other party then reverts; a revert of a leg never affirmed is refused by the service
// before anything is built, and by the chain past the check, leaving the state spendable.
import { describe, expect, it } from 'vitest';
import {
  RevertUnavailableError,
  affirmSettlementReceiver,
  affirmSettlementSender,
  revertReceiverAffirmation,
  revertSenderAffirmation,
} from '../settlement';
import { oneAssetSettlementFixture } from './fixtures/oneAssetSettlement';

describe('affirmation reverts on the dev chain', () => {
  const f = oneAssetSettlementFixture({
    name: 'revert test',
    symbol: 'BTHREER',
  });
  const {
    sender,
    receiver,
    stored,
    stateOf,
    legParams,
    expectSpendable,
    settlementStatus,
    legStatus,
    refusalOf,
  } = f;
  const settle = async (amount: bigint, memo: string) =>
    (await f.settle(amount, memo)).settlementId;

  it('a receiver revert rejects a pending transfer; the sender then reverts', async () => {
    const id = await settle(30n, 'receiver revert');
    const senderBefore = stateOf(sender);
    const receiverBefore = stateOf(receiver);
    await affirmSettlementSender(legParams(sender, id, 30n));
    expect(stateOf(sender)).toMatchObject({
      balance: senderBefore.balance - 30n,
      counter: 1,
    });
    await affirmSettlementReceiver(legParams(receiver, id, 30n));
    expect(stateOf(receiver)).toMatchObject({ counter: 1 });

    await revertReceiverAffirmation(legParams(receiver, id, 30n));
    expect(stateOf(receiver)).toEqual(receiverBefore);
    expect(await settlementStatus(id)).toBe('Rejected');
    expect(await legStatus(id, 'Receiver')).toBe('Finalized');

    await revertSenderAffirmation(legParams(sender, id, 30n));
    expect(stateOf(sender)).toEqual(senderBefore);
  }, 300_000);

  it('a sender revert rejects a pending transfer; the receiver then releases', async () => {
    const id = await settle(40n, 'sender revert');
    const other = await settle(5n, 'never affirmed');
    const senderBefore = stateOf(sender);
    const receiverBefore = stateOf(receiver);
    await affirmSettlementReceiver(legParams(receiver, id, 40n));
    expect(stateOf(receiver)).toMatchObject({ counter: 1 });
    await affirmSettlementSender(legParams(sender, id, 40n));
    expect(stateOf(sender)).toMatchObject({
      balance: senderBefore.balance - 40n,
      counter: 1,
    });

    // A leg the sender never affirmed: the service refuses before building anything, and the
    // chain refuses the same revert past the check (counter 1, so the library builds it).
    const leaf = stored(sender).leafIndex;
    const params = legParams(sender, other, 5n);
    const run = revertSenderAffirmation(params);
    await expect(run).rejects.toBeInstanceOf(RevertUnavailableError);
    await expect(run).rejects.toMatchObject({ reason: 'notAffirmed' });
    expect(params.sent).toBe(0);
    expect(await refusalOf('senderRevertAffirmation', sender, other, 5n)).toBe(
      'InvalidAffirmationStatusTransition',
    );
    expectSpendable(sender, leaf);

    await revertSenderAffirmation(legParams(sender, id, 40n));
    expect(stateOf(sender)).toEqual(senderBefore);
    expect(await settlementStatus(id)).toBe('Rejected');
    expect(await legStatus(id, 'Sender')).toBe('Finalized');

    // The Rejected + Affirmed row: the receiver releases its affirmation.
    await revertReceiverAffirmation(legParams(receiver, id, 40n));
    expect(stateOf(receiver)).toEqual(receiverBefore);
    // Pinned: once every party that affirmed has reverted, the settlement is finalized.
    expect(await settlementStatus(id)).toBe('Finalized');
  }, 300_000);
});
