// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// The same setup as settlementScenarios.chain.test.ts (fixtures/settlementScenario.ts):
// - a settlement with two legs of two assets, claimed and counter-updated;
// - a second claim, which the library refuses (nothing sent), and a second receiver
//   affirmation, which the chain refuses: the pending state is discarded, the balance unchanged;
// - an auditor decrypting a leg of the newest asset (nextAssetId - 1) through the app's bound
//   path (queryKeyHolderBounds + decryptSettlement with resolveBounds).
import {
  queryKeyHolderBounds,
  queryMaxAssetId,
} from '@/services/confidential/keyHolderAssets';
import { publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDirectDart } from '../dartDirect';
import { assertSpendable, restoreAccountAssetState } from '../helpers';
import {
  affirmSettlementReceiver,
  affirmSettlementSender,
  claimAssets,
  decryptSettlement,
  decryptSettlementLegs,
  updateSenderCounter,
} from '../settlement';
import { decryptLegAsParty } from '../settlement/decryptSettlement';
import {
  NotInvolvedInLegError,
  queryEncryptedLegBytes,
} from '../settlement/settlementHelpers';
import {
  MINT_X,
  MINT_Y,
  settlementScenarioFixture,
} from './fixtures/settlementScenario';

describe('a settlement of two assets on the dev chain', () => {
  const f = settlementScenarioFixture();
  const { sender, receiver, auditor } = f;
  const { stored, stateOf, legParams, mediate, settle } = f;
  const { settlementStatus } = f;
  let api: ApiPromise;
  let assetX: number;
  let assetY: number;
  beforeAll(() => {
    ({ api, assetX, assetY } = f.ctx);
  });

  describe('two legs of two assets', () => {
    let settlementId: string;

    it('is created and decrypted leg by leg', async () => {
      ({ settlementId } = await settle(
        [
          [assetX, 50n],
          [assetY, 20n],
        ],
        'two assets',
      ));
      const legs = await decryptSettlementLegs({
        settlementId,
        polkadotApi: api,
        dart: createDirectDart(receiver.keys),
        maxAmount: MINT_X,
      });
      expect(
        legs.map((l) =>
          l.status === 'success'
            ? [l.legId, l.leg.assetId, l.leg.amount, l.roles]
            : l,
        ),
      ).toEqual([
        [0, String(assetX), '50', ['receiver', 'mediator']],
        [1, String(assetY), '20', ['receiver', 'mediator']],
      ]);
    }, 120_000);

    it('lets the auditor of the newest asset decrypt its leg through the app bounds', async () => {
      // The bound is the newest asset: nextAssetId - 1. An off-by-one maxAssetId would hide its
      // legs. Asset Y was the newest when created, but files running alongside this one create
      // assets too, so Y may no longer be the newest: the bound must be exactly nextAssetId - 1
      // (read with no asset created in between), and it is inclusive (Y's leg shows with a
      // bound of exactly Y, below, and is hidden one below it).
      const nextAssetId = async () =>
        (await api.query.confidentialAssets.nextAssetId()).toNumber();
      let newest: number;
      let maxAssetId: number | null;
      do {
        newest = (await nextAssetId()) - 1;
        maxAssetId = await queryMaxAssetId(api);
      } while ((await nextAssetId()) - 1 !== newest);
      expect(maxAssetId).toBe(newest);
      expect(newest).toBeGreaterThanOrEqual(assetY);
      const auditorKeys = publicKeysOf(auditor.keys);
      let resolved = 0;
      const result = await decryptSettlement({
        settlementId,
        legId: 1,
        polkadotApi: api,
        dart: createDirectDart(auditor.keys),
        resolveBounds: async () => {
          resolved++;
          // Read with no asset created in between, so the bound must be exactly the newest
          // asset at that moment: Y, or a newer one another file created since.
          let newestNow: number;
          let bounds: Awaited<ReturnType<typeof queryKeyHolderBounds>>;
          do {
            newestNow = (await nextAssetId()) - 1;
            bounds = await queryKeyHolderBounds(
              api,
              auditorKeys.accountPublicKey,
              auditorKeys.encryptionPublicKey,
            );
          } while ((await nextAssetId()) - 1 !== newestNow);
          console.info(
            `[two assets bounds] newest asset ${newestNow}, asset Y ${assetY}: ${newestNow > assetY ? 'created alongside after Y' : 'Y is the newest'}`,
          );
          expect(newestNow).toBeGreaterThanOrEqual(assetY);
          expect(bounds).toEqual({ maxAmount: MINT_X, maxAssetId: newestNow });
          return bounds;
        },
      });
      expect(resolved).toBe(1);
      expect(result.decryptedAs).toBe('auditor');
      expect(result.leg).toMatchObject({
        assetId: String(assetY),
        amount: '20',
        roles: ['auditor'],
      });
      expect(result.leg.mediatorIndex).toBeUndefined();

      // A bound of exactly Y (the newest when it was created) shows the leg...
      await expect(
        decryptSettlement({
          settlementId,
          legId: 1,
          polkadotApi: api,
          dart: createDirectDart(auditor.keys),
          maxAmount: MINT_X,
          maxAssetId: assetY,
        }),
      ).resolves.toMatchObject({ decryptedAs: 'auditor' });
      // ...and one below it hides the leg.
      await expect(
        decryptSettlement({
          settlementId,
          legId: 1,
          polkadotApi: api,
          dart: createDirectDart(auditor.keys),
          maxAmount: MINT_X,
          maxAssetId: assetY - 1,
        }),
      ).rejects.toBeInstanceOf(NotInvolvedInLegError);

      // How long a party check (tryDecrypt) takes on a leg the key is not a party of.
      const legBytes = await queryEncryptedLegBytes(api, settlementId, 1);
      const auditorDart = createDirectDart(auditor.keys);
      const runs = 5;
      const start = performance.now();
      for (let i = 0; i < runs; i++) {
        expect(
          await decryptLegAsParty(1, legBytes, auditorDart),
        ).toBeUndefined();
      }
      const perCall = (performance.now() - start) / runs;
      console.info(
        `[two assets timing] tryDecrypt on a non-party leg: ${perCall.toFixed(1)} ms per call`,
      );
    }, 120_000);

    it('executes after both legs are affirmed by both parties and the mediators', async () => {
      for (const [legId, assetId, amount] of [
        [0, assetX, 50n],
        [1, assetY, 20n],
      ] as const) {
        await affirmSettlementSender(
          legParams(sender, settlementId, legId, assetId, amount),
        );
        await affirmSettlementReceiver(
          legParams(receiver, settlementId, legId, assetId, amount),
        );
        await mediate(receiver, settlementId, legId, assetId, amount);
      }
      expect(await settlementStatus(settlementId)).toBe('Pending');
      await mediate(auditor, settlementId, 0, assetX, 50n);
      expect(await settlementStatus(settlementId)).toBe('Executed');
    }, 400_000);

    it('refuses a second claim (library) and a second affirmation (chain), discarding the pending state', async () => {
      await claimAssets(legParams(receiver, settlementId, 1, assetY));
      expect(stateOf(receiver, assetY)).toEqual({
        balance: 20n,
        counter: 0,
        pending: false,
      });
      const expectUnchanged = (
        before: AccountAssetStateRecord,
        expected: { balance: bigint; counter: number },
      ) => {
        const after = stored(receiver, assetY);
        expect(after.leafIndex).toBe(before.leafIndex);
        expect(after.pendingUnknown).toBeUndefined();
        expect(stateOf(receiver, assetY)).toEqual({
          ...expected,
          pending: false,
        });
        const state = restoreAccountAssetState(after.stateBytes);
        try {
          expect(() => assertSpendable(after, state)).not.toThrow();
        } finally {
          state.free();
        }
      };

      // A second claim of the same leg: at counter 0 the library refuses to build the proof
      // (`ProofFailed`), so nothing is sent.
      let before = stored(receiver, assetY);
      await expect(
        claimAssets(legParams(receiver, settlementId, 1, assetY)),
      ).rejects.toMatchObject({ code: 'ProofFailed' });
      expectUnchanged(before, { balance: 20n, counter: 0 });

      // A transaction the chain refuses: a second receiver affirmation of the same leg. The
      // library builds it (counter 1), the chain refuses it, and the pending state is discarded.
      const other = await settle([[assetY, 5n]], 'refused');
      await affirmSettlementReceiver(
        legParams(receiver, other.settlementId, 0, assetY, 5n),
      );
      expect(stateOf(receiver, assetY)).toMatchObject({ counter: 1 });
      before = stored(receiver, assetY);
      await expect(
        affirmSettlementReceiver(
          legParams(receiver, other.settlementId, 0, assetY, 5n),
        ),
      ).rejects.toThrow(/confidentialAssets\./); // the chain's dispatch error
      expectUnchanged(before, { balance: 20n, counter: 1 });
    }, 300_000);

    it('claims and counter-updates the rest: balances match', async () => {
      await claimAssets(legParams(receiver, settlementId, 0, assetX));
      await updateSenderCounter(legParams(sender, settlementId, 0, assetX));
      await updateSenderCounter(legParams(sender, settlementId, 1, assetY));

      expect(stateOf(sender, assetX)).toEqual({
        // 50 moved in this file. (Before the split, the receiver-mediator scenario in
        // settlementScenarios.chain.test.ts had moved 100 of X first: 150 then.)
        balance: MINT_X - 50n,
        counter: 0,
        pending: false,
      });
      expect(stateOf(sender, assetY)).toEqual({
        balance: MINT_Y - 20n,
        counter: 0,
        pending: false,
      });
      expect(stateOf(receiver, assetX)).toEqual({
        balance: 50n,
        counter: 0,
        pending: false,
      });
      // Counter 1: the receiver affirmed the leg of the refused-affirmation settlement.
      expect(stateOf(receiver, assetY)).toEqual({
        balance: 20n,
        counter: 1,
        pending: false,
      });
    }, 300_000);
  });
});
