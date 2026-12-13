// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// End-to-end cases settlement.chain.test.ts doesn't cover (setup: fixtures/settlementScenario.ts):
// - keys: the sender and receiver are accounts 0 and 1 of one mnemonic, the auditor account 0
//   of another;
// - a proof built from an account leaf at index 64 or more (the tree is padded past 64 leaves),
//   which reads a second leaf group: it exercises the exclusive `maxLeafIndex()`;
// - a receiver who is also a mediator of the leg: the real mediator index from decryption is
//   the one the chain records its affirmation under.
// The two-asset settlement is in settlementTwoAssets.chain.test.ts.
import { keysFromMnemonic, publicKeysOf } from '@/test/keys';
import type { ApiPromise } from '@polkadot/api';
import { AccountLeafPathBuilder } from '@polymesh/dart-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDirectDart } from '../dartDirect';
import { restoreAccountAssetState } from '../helpers';
import {
  affirmSettlementReceiver,
  affirmSettlementSender,
  claimAssets,
  decryptSettlement,
  updateSenderCounter,
} from '../settlement';
import {
  LEAF_GROUP,
  MINT_X,
  MINT_Y,
  settlementScenarioFixture,
} from './fixtures/settlementScenario';

describe('settlement scenarios on the dev chain', () => {
  const f = settlementScenarioFixture();
  const { sender, receiver, auditor } = f;
  const { stored, stateOf, legParams, mediate, settle } = f;
  const { settlementStatus, mediatorStatus } = f;
  let api: ApiPromise;
  let mnemonic1: string;
  let assetX: number;
  let assetY: number;
  let leafCount: number;
  beforeAll(() => {
    ({ api, mnemonic1, assetX, assetY, leafCount } = f.ctx);
  });

  it('uses accounts 0 and 1 of one mnemonic and account 0 of another, all registered', async () => {
    const s = publicKeysOf(sender.keys);
    const r = publicKeysOf(receiver.keys);
    const a = publicKeysOf(auditor.keys);
    expect(
      new Set([s.accountPublicKey, r.accountPublicKey, a.accountPublicKey])
        .size,
    ).toBe(3);
    expect(
      new Set([
        s.encryptionPublicKey,
        r.encryptionPublicKey,
        a.encryptionPublicKey,
      ]).size,
    ).toBe(3);
    // Derivation is deterministic: the same mnemonic and index give the same keys.
    const again = keysFromMnemonic(mnemonic1, 1);
    try {
      expect(publicKeysOf(again)).toEqual(r);
    } finally {
      again.clear();
    }
    for (const p of [sender, receiver, auditor]) {
      const did = await api.query.confidentialAssets.accountDid(
        publicKeysOf(p.keys).accountPublicKey,
      );
      expect(did.unwrap().toHex()).toBe(p.did);
    }
  });

  it('built the mint proofs from account leaves at index 64 or more', async () => {
    expect(leafCount).toBeGreaterThan(Number(LEAF_GROUP));
    for (const assetId of [assetX, assetY]) {
      const record = stored(sender, assetId);
      const leafIndex = BigInt(record.leafIndex!);
      expect(leafIndex).toBeGreaterThanOrEqual(LEAF_GROUP);
      // The leaf is in a group past the first: its path reads leaves [64k, 64k + 64).
      const height = (
        await api.query.confidentialAssets.accountCurveTreeHeight()
      ).toNumber();
      const builder = new AccountLeafPathBuilder(leafIndex, height, 1);
      try {
        expect(builder.minLeafIndex()).toBeGreaterThanOrEqual(LEAF_GROUP);
        expect(builder.maxLeafIndex()).toBe(
          builder.minLeafIndex() + LEAF_GROUP,
        );
      } finally {
        builder.free();
      }
      // The minted state is the chain's leaf at that index.
      const state = restoreAccountAssetState(record.stateBytes);
      try {
        const leaf =
          await api.query.confidentialAssets.accountLeaves(leafIndex);
        expect(leaf.unwrap().toHex()).toBe(state.commitment());
      } finally {
        state.free();
      }
    }
    expect(stateOf(sender, assetX)).toEqual({
      balance: MINT_X,
      counter: 0,
      pending: false,
    });
    expect(stateOf(sender, assetY)).toEqual({
      balance: MINT_Y,
      counter: 0,
      pending: false,
    });
  });

  describe('a receiver who is also a mediator of the leg', () => {
    it('affirms as receiver and as mediator under the decrypted mediator index', async () => {
      const { settlementId } = await settle([[assetX, 100n]], 'mediator-party');

      const asReceiver = await decryptSettlement({
        settlementId,
        legId: 0,
        polkadotApi: api,
        dart: createDirectDart(receiver.keys),
        maxAmount: MINT_X,
      });
      expect(asReceiver.decryptedAs).toBe('participant');
      expect(asReceiver.leg.roles).toEqual(['receiver', 'mediator']);
      const receiverIndex = asReceiver.leg.mediatorIndex;
      expect(receiverIndex === 0 || receiverIndex === 1).toBe(true);

      const asOther = await decryptSettlement({
        settlementId,
        legId: 0,
        polkadotApi: api,
        dart: createDirectDart(auditor.keys),
        maxAmount: MINT_X,
      });
      expect(asOther.decryptedAs).toBe('mediator');
      const otherIndex = asOther.leg.mediatorIndex!;
      expect(otherIndex).toBe(1 - receiverIndex!);

      await affirmSettlementSender(
        legParams(sender, settlementId, 0, assetX, 100n),
      );
      await affirmSettlementReceiver(
        legParams(receiver, settlementId, 0, assetX, 100n),
      );
      await mediate(receiver, settlementId, 0, assetX, 100n);
      // The chain recorded the receiver's mediator affirmation under its decrypted index.
      expect(await mediatorStatus(settlementId, 0, receiverIndex!)).toBe(
        'Affirmed',
      );
      expect(await mediatorStatus(settlementId, 0, otherIndex)).not.toBe(
        'Affirmed',
      );
      expect(await settlementStatus(settlementId)).toBe('Pending');

      await mediate(auditor, settlementId, 0, assetX, 100n);
      expect(await settlementStatus(settlementId)).toBe('Executed');

      await claimAssets(legParams(receiver, settlementId, 0, assetX));
      await updateSenderCounter(legParams(sender, settlementId, 0, assetX));
      expect(stateOf(sender, assetX)).toEqual({
        balance: MINT_X - 100n,
        counter: 0,
        pending: false,
      });
      expect(stateOf(receiver, assetX)).toEqual({
        balance: 100n,
        counter: 0,
        pending: false,
      });
    }, 300_000);
  });
});
