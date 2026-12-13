// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// Instant affirmations and reverts by both parties (split from instantAndRevert.chain.test.ts).
// An issuer (the sender) creates an asset with one mediator, so "every other party, mediators
// included" is exercised, and mints to its own account (fixtures/oneAssetSettlement.ts).
// Through the settlement services, the checks refuse an instant affirmation or a revert the
// chain would refuse, before anything is built, and the chain's own refusals leave the state
// spendable.
import { describe, expect, it } from 'vitest';
import {
  InstantAffirmationUnavailableError,
  RevertUnavailableError,
  affirmSettlementInstantReceiver,
  affirmSettlementReceiver,
  affirmSettlementSender,
  claimAssets,
  revertReceiverAffirmation,
  revertSenderAffirmation,
  updateSenderCounter,
} from '../settlement';
import { oneAssetSettlementFixture } from './fixtures/oneAssetSettlement';

describe('instant affirmation and revert refusals on the dev chain', () => {
  const f = oneAssetSettlementFixture({
    name: 'refusal test',
    symbol: 'BTHREEF',
  });
  const {
    sender,
    receiver,
    stored,
    stateOf,
    legParams,
    expectSpendable,
    mediate,
    settlementStatus,
    refusalOf,
  } = f;
  const settle = async (amount: bigint, memo: string) =>
    (await f.settle(amount, memo)).settlementId;

  describe('refusals', () => {
    let pendingId: string;

    it('refuses to build an instant affirmation that is not the last one', async () => {
      pendingId = await settle(20n, 'not last');
      await affirmSettlementSender(legParams(sender, pendingId, 20n));
      const backup = stored(receiver);
      const params = legParams(receiver, pendingId, 20n);
      const run = affirmSettlementInstantReceiver(params);
      await expect(run).rejects.toBeInstanceOf(
        InstantAffirmationUnavailableError,
      );
      await expect(run).rejects.toMatchObject({ reason: 'othersPending' });
      expect(params.sent).toBe(0);
      expect(stored(receiver)).toBe(backup);
    }, 300_000);

    it('the chain refuses an instant affirmation that slipped past the check', async () => {
      const leaf = stored(receiver).leafIndex;
      const balance = stateOf(receiver).balance;
      expect(
        await refusalOf('instantReceiverAffirmation', receiver, pendingId, 20n),
      ).toBe('NotLastPendingAffirmation');
      expectSpendable(receiver, leaf);
      expect(stateOf(receiver).balance).toBe(balance);

      // Clean up: the sender's revert rejects the settlement and returns the amount.
      await revertSenderAffirmation(legParams(sender, pendingId, 20n));
      expect(stateOf(sender).counter).toBe(0);
    }, 300_000);

    let executedId: string;

    it('the chain refuses an instant affirmation from a party that already affirmed, and after the settlement executed', async () => {
      executedId = await settle(10n, 'instant refusals');
      await mediate(executedId, 10n);
      await affirmSettlementReceiver(legParams(receiver, executedId, 10n));
      // One affirmation left, and it is the sender's.
      let leaf = stored(receiver).leafIndex;
      expect(
        await refusalOf(
          'instantReceiverAffirmation',
          receiver,
          executedId,
          10n,
        ),
      ).toBe('InvalidAffirmationStatusTransition');
      expectSpendable(receiver, leaf);

      await affirmSettlementSender(legParams(sender, executedId, 10n));
      expect(await settlementStatus(executedId)).toBe('Executed');
      leaf = stored(receiver).leafIndex;
      expect(
        await refusalOf(
          'instantReceiverAffirmation',
          receiver,
          executedId,
          10n,
        ),
      ).toBe('NotLastPendingAffirmation');
      expectSpendable(receiver, leaf);
    }, 300_000);

    it('the chain refuses a receiver revert after execution', async () => {
      expect(stateOf(receiver).counter).toBe(1);
      const leaf = stored(receiver).leafIndex;
      expect(
        await refusalOf('receiverRevertAffirmation', receiver, executedId, 10n),
      ).toBe('SettlementAlreadyExecuted');
      expectSpendable(receiver, leaf);

      const params = legParams(receiver, executedId, 10n);
      const run = revertReceiverAffirmation(params);
      await expect(run).rejects.toBeInstanceOf(RevertUnavailableError);
      await expect(run).rejects.toMatchObject({ reason: 'tooLate' });
      expect(params.sent).toBe(0);

      const balance = stateOf(receiver).balance;
      await claimAssets(legParams(receiver, executedId));
      expect(stateOf(receiver)).toEqual({
        balance: balance + 10n,
        counter: 0,
        pending: false,
      });
      await updateSenderCounter(legParams(sender, executedId));
      expect(stateOf(sender).counter).toBe(0);
    }, 300_000);
  });
});
