// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// The same setup as settlement.chain.test.ts (fixtures/oneAssetSettlement.ts). Through the
// settlement services:
// 1. a 0-amount leg is created, decrypted and affirmed;
// 2. reverts the library or the chain refuse (counter 0; a leg never affirmed) are surfaced and
//    leave the state spendable, the service refuses a leg never affirmed before building
//    anything, and an affirmation then reverted (on a pending settlement) restores balance and
//    counter and rejects the settlement.
import { submitterFor } from '@/test/chain';
import type { ApiPromise } from '@polkadot/api';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDirectDart } from '../dartDirect';
import { assertSpendable, restoreAccountAssetState } from '../helpers';
import {
  affirmSettlementReceiver,
  affirmSettlementSender,
  decryptSettlement,
  LegProofRefusedError,
  revertSenderAffirmation,
  RevertUnavailableError,
  runLegStateProof,
} from '../settlement';
import {
  MINTED,
  oneAssetSettlementFixture,
} from './fixtures/oneAssetSettlement';

describe('settlement reverts and a 0-amount leg on the dev chain', () => {
  const f = oneAssetSettlementFixture({
    name: 'zero and revert test',
    symbol: 'ASEVENR',
    withAuditor: true,
  });
  const { sender, receiver } = f;
  const { stored, stateOf, legParams, settle, settlementStatus } = f;
  let api: ApiPromise;
  beforeAll(() => {
    ({ api } = f.ctx);
  });

  describe('a 0-amount leg', () => {
    it('is created, decrypted and affirmed through the services', async () => {
      // If the chain refused a 0-amount leg, createSettlement would throw the refusal here.
      const before = stateOf(receiver);
      const { settlementId } = await settle(0n, 'zero');
      const asReceiver = await decryptSettlement({
        settlementId,
        legId: 0,
        polkadotApi: api,
        dart: createDirectDart(receiver.keys),
        maxAmount: MINTED,
      });
      expect(asReceiver.leg.amount).toBe('0');

      await affirmSettlementReceiver(legParams(receiver, settlementId, 0n));
      // The balance is unchanged and the counter goes up by one. (Run after the 250 leg, in
      // settlement.chain.test.ts before the split, that was 250 and 1.)
      expect(stateOf(receiver)).toMatchObject({
        balance: before.balance,
        counter: before.counter + 1,
      });
    }, 180_000);
  });

  describe('a sender affirmation, reverted', () => {
    it('surfaces refused reverts, then restores the balance and counter', async () => {
      const before = stateOf(sender);
      expect(before.counter).toBe(0);
      const a = await settle(100n, 'revert A');
      const b = await settle(10n, 'revert B');
      const expectUnchangedAndSpendable = (leafIndex: string | null) => {
        expect(stored(sender).leafIndex).toBe(leafIndex);
        expect(stored(sender).pendingUnknown).toBeUndefined();
        const state = restoreAccountAssetState(stored(sender).stateBytes);
        try {
          expect(() => assertSpendable(stored(sender), state)).not.toThrow();
        } finally {
          state.free();
        }
      };

      // With counter 0 the library refuses to build the revert (`ProofFailed`): nothing is sent.
      // (Through the flow directly: the service's check would stop it before the library.)
      let leaf = stored(sender).leafIndex;
      await expect(
        runLegStateProof(
          'senderRevertAffirmation',
          legParams(sender, b.settlementId, 10n),
        ),
      ).rejects.toMatchObject({ code: 'ProofFailed' });
      expectUnchangedAndSpendable(leaf);

      await affirmSettlementSender(legParams(sender, a.settlementId, 100n));
      expect(stateOf(sender)).toMatchObject({
        balance: before.balance - 100n,
        counter: 1,
      });

      // Reverting leg B, never affirmed: the service refuses before building anything.
      leaf = stored(sender).leafIndex;
      let sent = 0;
      const submit = submitterFor(api, sender.pair);
      const counted = {
        ...legParams(sender, b.settlementId, 10n),
        submitTransaction: (p: Parameters<typeof submit>[0]) => {
          sent += 1;
          return submit(p);
        },
      };
      const refusedEarly = revertSenderAffirmation(counted);
      await expect(refusedEarly).rejects.toBeInstanceOf(RevertUnavailableError);
      await expect(refusedEarly).rejects.toMatchObject({
        reason: 'notAffirmed',
      });
      expect(sent).toBe(0);
      expectUnchangedAndSpendable(leaf);

      // The same revert past the check: the chain refuses it and the pending state is
      // discarded (same leaf, not flagged).
      const refused = runLegStateProof(
        'senderRevertAffirmation',
        legParams(sender, b.settlementId, 10n),
      );
      await expect(refused).rejects.toBeInstanceOf(LegProofRefusedError);
      await expect(refused).rejects.toThrow(
        /InvalidAffirmationStatusTransition/,
      );
      expectUnchangedAndSpendable(leaf);

      // A on a pending settlement: the revert restores balance and counter, and rejects it.
      // The sender was the only party that had affirmed, so nothing is left to revert and the
      // chain finalizes the settlement at once.
      expect(await settlementStatus(a.settlementId)).toBe('Pending');
      await revertSenderAffirmation(legParams(sender, a.settlementId, 100n));
      expect(stateOf(sender)).toEqual(before);
      expect(await settlementStatus(a.settlementId)).toBe('Finalized');
    }, 300_000);
  });
});
