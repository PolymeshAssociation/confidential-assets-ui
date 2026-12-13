// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// An issuer creates an asset with a mediator (its own account with the Mediator/Auditor claims)
// and an auditor, and mints to its own account, the sender (fixtures/oneAssetSettlement.ts).
// Through the settlement services, a 250 leg is created, decrypted by all four parties,
// affirmed by sender, receiver and mediator (executed), then claimed and counter-updated:
// balances and counters end right. The 0-amount leg and the reverts are in
// settlementZeroAndRevert.chain.test.ts.
import { newDartKeys, submitterFor } from '@/test/chain';
import { publicKeysOf } from '@/test/keys';
import type { ApiPromise } from '@polkadot/api';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDirectDart } from '../dartDirect';
import {
  affirmSettlementMediator,
  affirmSettlementReceiver,
  affirmSettlementSender,
  claimAssets,
  decryptSettlement,
  decryptSettlementLegs,
  updateSenderCounter,
} from '../settlement';
import type { Party } from './fixtures/oneAssetSettlement';
import {
  MINTED,
  oneAssetSettlementFixture,
} from './fixtures/oneAssetSettlement';

describe('settlements on the dev chain', () => {
  const f = oneAssetSettlementFixture({
    name: 'settlement test',
    symbol: 'ASEVEN',
    withAuditor: true,
  });
  const { sender, receiver, mediator, auditor } = f;
  const { stored, stateOf, legParams, settle, settlementStatus } = f;
  let api: ApiPromise;
  let assetId: number;
  beforeAll(() => {
    ({ api, assetId } = f.ctx);
  });

  describe('a 250 leg, affirmed by everyone, claimed and counter-updated', () => {
    let settlementId: string;

    it('creates the settlement with a UTF-8 memo', async () => {
      const memo = 'leg ✓ 0x12';
      const result = await settle(250n, memo);
      settlementId = result.settlementId;
      expect(settlementId).toMatch(/^0x[0-9a-f]{64}$/);
      expect(result.memo).toBe(memo);
      expect(result.legCount).toBe(1);
      expect(await settlementStatus(settlementId)).toBe('Pending');
      const onChainMemo =
        await api.query.confidentialAssets.settlementMemo(settlementId);
      expect(Buffer.from(onChainMemo.unwrap().toU8a(true)).toString()).toBe(
        memo,
      );
    }, 120_000);

    it('decrypts the leg as sender, receiver, mediator and auditor', async () => {
      const senderEnc = publicKeysOf(sender.keys).encryptionPublicKey;
      const receiverEnc = publicKeysOf(receiver.keys).encryptionPublicKey;
      const decrypt = (p: Party) =>
        decryptSettlement({
          settlementId,
          legId: 0,
          polkadotApi: api,
          dart: createDirectDart(p.keys),
          maxAmount: MINTED,
        });

      const asSender = await decrypt(sender);
      expect(asSender.decryptedAs).toBe('participant');
      expect(asSender.leg).toEqual({
        legId: 0,
        assetId: String(assetId),
        amount: '250',
        senderEncryptionKey: senderEnc,
        receiverEncryptionKey: receiverEnc,
        roles: ['sender'],
      });

      const asReceiver = await decrypt(receiver);
      expect(asReceiver.leg.roles).toEqual(['receiver']);
      expect(asReceiver.leg.amount).toBe('250');

      const asMediator = await decrypt(mediator);
      expect(asMediator.decryptedAs).toBe('mediator');
      expect(asMediator.leg.roles).toEqual(['mediator']);
      expect(asMediator.leg.mediatorIndex).toBe(0);
      expect(asMediator.leg.amount).toBe('250');

      const asAuditor = await decrypt(auditor);
      expect(asAuditor.decryptedAs).toBe('auditor');
      expect(asAuditor.leg.roles).toEqual(['auditor']);
      expect(asAuditor.leg.mediatorIndex).toBeUndefined();
      expect(asAuditor.leg.amount).toBe('250');

      // The batch decryption gives the same leg, and not-involved for an outsider.
      const outsider = newDartKeys();
      try {
        const [batch] = await decryptSettlementLegs({
          settlementId,
          polkadotApi: api,
          dart: createDirectDart(outsider),
          maxAmount: MINTED,
        });
        expect(batch).toEqual({ status: 'not-involved', legId: 0 });
      } finally {
        outsider.clear();
      }
    }, 120_000);

    it('executes once sender, receiver and mediator affirm', async () => {
      await affirmSettlementSender(legParams(sender, settlementId, 250n));
      expect(stateOf(sender)).toEqual({
        balance: MINTED - 250n,
        counter: 1,
        pending: false,
      });

      await affirmSettlementReceiver(legParams(receiver, settlementId, 250n));
      expect(stateOf(receiver)).toMatchObject({ balance: 0n, counter: 1 });
      expect(await settlementStatus(settlementId)).toBe('Pending');

      await affirmSettlementMediator({
        settlementId,
        legId: 0,
        assetId: String(assetId),
        amount: 250n,
        accept: true,
        polkadotApi: api,
        dart: createDirectDart(mediator.keys),
        submitTransaction: submitterFor(api, mediator.pair),
      });
      expect(await settlementStatus(settlementId)).toBe('Executed');
    }, 180_000);

    it('lets the receiver claim and the sender update its counter', async () => {
      const claimed = await claimAssets(legParams(receiver, settlementId));
      expect(claimed.balance).toBe(250n);
      expect(claimed.accountAssetState).toBe(stored(receiver));

      await updateSenderCounter(legParams(sender, settlementId));

      expect(stateOf(sender)).toEqual({
        balance: MINTED - 250n,
        counter: 0,
        pending: false,
      });
      expect(stateOf(receiver)).toEqual({
        balance: 250n,
        counter: 0,
        pending: false,
      });
      expect(stored(sender).pendingUnknown).toBeUndefined();
      expect(stored(receiver).pendingUnknown).toBeUndefined();
    }, 180_000);
  });
});
