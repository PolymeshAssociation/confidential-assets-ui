// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944) and, where available, the local SubQuery that indexes it
// (CHAIN_TEST_INDEXER_URL, default http://localhost:3001/graphql). Run with `pnpm test:chain`;
// excluded from `pnpm test`. The indexer source is skipped, with the reason logged, when that
// indexer is unreachable, older than v20 or of another chain.
//
// The auditor and mediator console: an issuer creates an asset with one mediator and one
// auditor (fixtures/oneAssetSettlement.ts), and each key holder scans the open legs for the ones
// its key reads, through chain storage and through the indexer.
import { isDecisionRow } from '@/components/oversight/oversightView';
import type { IndexerClient } from '@/services/indexer';
import {
  OPEN_SETTLEMENT_STATUSES,
  fetchSettlementLegs,
  readIndexerInfo,
} from '@/services/indexer';
import { newDartKeys, submitterFor } from '@/test/chain';
// Not re-exported from '@/test/chain' (see indexerDiscovery.chain.test.ts).
import { probeIndexer, waitForIndexerAtHead } from '@/test/chain/indexer';
import { reportNote } from '@/test/chain/note';
import { publicKeysOf } from '@/test/keys';
import type { ApiPromise } from '@polkadot/api';
import type { AccountKeys } from '@polymesh/dart-wasm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chainLegPages } from '../chainLegScan';
import { createDirectDart } from '../dartDirect';
import { readFinalizedBlock } from '../finalizedBlock';
import { legBytesFromIndexerHex } from '../indexerLegBytes';
import { queryMaxAssetId } from '../keyHolderAssets';
import { confirmOpenLegs } from '../keyHolderConfirm';
import type { KeyHolderMatch, KeyHolderScanBounds } from '../keyHolderScan';
import { scanKeyHolderLegs } from '../keyHolderScan';
import type { LegPages } from '../legSource';
import { indexerLegPages } from '../legSource';
import type { OversightLeg } from '../oversightScan';
import { runFinishedScan, runOversightScan } from '../oversightScan';
import {
  affirmSettlementMediator,
  affirmSettlementReceiver,
  affirmSettlementSender,
  claimAssets,
  decryptEncryptedLegLazily,
  revertSenderAffirmation,
  updateSenderCounter,
} from '../settlement';
import {
  MINTED,
  oneAssetSettlementFixture,
} from './fixtures/oneAssetSettlement';

/** Measurements: written to stderr, which the run's log keeps. */
const note = reportNote('oversight');

const indexer: IndexerClient | null = await probeIndexer();

describe('auditor and mediator console on the dev chain', () => {
  const f = oneAssetSettlementFixture({
    name: 'oversight test',
    symbol: 'BSIX',
    withAuditor: true,
  });
  const { sender, receiver, mediator, auditor } = f;
  const LEG_AMOUNT = 5n;
  let api: ApiPromise;
  let assetId: number;
  /** The settlement of tests 1 to 3. */
  let first: string;
  /** A stranger: fresh DART keys no asset names. */
  let stranger: AccountKeys;

  beforeAll(async () => {
    ({ api, assetId } = f.ctx);
    stranger = newDartKeys();
    first = (await f.settle(LEG_AMOUNT, 'oversight')).settlementId;
  }, 300_000);

  afterAll(() => {
    stranger?.clear();
  });

  const bounds = async (
    maxAmount: bigint | null = MINTED,
  ): Promise<KeyHolderScanBounds & { at: string; number: number }> => {
    const finalized = await readFinalizedBlock(api);
    return {
      at: finalized.hash,
      number: finalized.number,
      maxAmount,
      maxAssetId: await queryMaxAssetId(api, finalized.hash),
    };
  };

  const scan = async (
    keys: AccountKeys,
    source: 'chain' | 'indexer',
    maxAmount: bigint | null = MINTED,
  ) => {
    const b = await bounds(maxAmount);
    let pages: LegPages;
    if (source === 'chain') {
      pages = chainLegPages(api, { at: b.at });
    } else {
      await waitForIndexerAtHead(indexer!, api);
      pages = indexerLegPages(indexer!, {
        statuses: OPEN_SETTLEMENT_STATUSES,
        finalizedNumber: b.number,
      });
    }
    const started = Date.now();
    const result = await scanKeyHolderLegs({
      pages,
      dart: createDirectDart(keys),
      bounds: b,
      rereadMaxAssetId: () => queryMaxAssetId(api),
    });
    return { ...result, ms: Date.now() - started };
  };
  const ours = (matched: KeyHolderMatch[], settlementId: string) =>
    matched.filter((m) => m.leg.settlementId === settlementId);

  it('1. the auditor finds its leg, from chain storage and from the indexer', async () => {
    const sources: ('chain' | 'indexer')[] = indexer
      ? ['chain', 'indexer']
      : ['chain'];
    if (!indexer) note('indexer source skipped: no supported indexer');
    for (const source of sources) {
      const r = await scan(auditor.keys, source);
      note(
        `auditor scan (${source}): ${r.scanned} legs, ${r.matched.length} matched, ${r.unreadable} unreadable, ${r.ms} ms, complete ${r.complete}`,
      );
      const mine = ours(r.matched, first);
      expect(mine, source).toHaveLength(1);
      expect(mine[0]).toMatchObject({ role: 'auditor', read: 'yes' });
      expect(mine[0].values).toMatchObject({
        role: 'Auditor',
        assetId,
        amount: LEG_AMOUNT,
      });
      // Every match the auditor has is of an asset it audits.
      for (const m of r.matched) {
        if (m.values) expect(m.values.role).toBe('Auditor');
      }
    }
    const none = await scan(stranger, 'chain');
    expect(none.matched).toEqual([]);
  }, 180_000);

  it('2. the mediator finds its leg with its index, and sees both parties', async () => {
    const r = await scan(mediator.keys, 'chain');
    const mine = ours(r.matched, first);
    expect(mine).toHaveLength(1);
    const { results } = await createDirectDart(mediator.keys).scanLegs({
      legs: [mine[0].leg.bytes],
    });
    expect(results[0]).toMatchObject({ ok: true });
    const index = results[0].ok ? results[0].mediatorIndex : undefined;
    expect(index).toBeDefined();
    expect(mine[0]).toMatchObject({ role: 'mediator', roleIndex: index });
    expect(mine[0].values).toMatchObject({
      role: 'Mediator',
      roleIndex: index,
      assetId,
      amount: LEG_AMOUNT,
      sender: publicKeysOf(sender.keys).encryptionPublicKey,
      receiver: publicKeysOf(receiver.keys).encryptionPublicKey,
    });
  }, 120_000);

  it("3. confirm matches the chain, and follows the mediator's acceptance", async () => {
    const r = await scan(mediator.keys, 'chain');
    const [m] = ours(r.matched, first);
    const legs = [
      {
        settlementId: first,
        legId: 0,
        bytes: m.leg.bytes,
        mediatorIndex: m.roleIndex,
      },
    ];
    const before = await confirmOpenLegs(api, legs);
    expect(before.confirmations[0]).toMatchObject({
      onChain: true,
      bytesEqual: true,
      settlementStatus: 'Pending',
      mediatorStatus: 'Pending',
    });
    await f.mediate(first, LEG_AMOUNT);
    const after = await confirmOpenLegs(api, legs);
    expect(after.confirmations[0]).toMatchObject({
      settlementStatus: 'Pending',
      mediatorStatus: 'Affirmed',
    });
  }, 180_000);

  it('4. a mediator rejection rejects the transfer; the leg stays in an open scan', async () => {
    const { settlementId } = await f.settle(7n, 'reject');
    await affirmSettlementSender(f.legParams(sender, settlementId, 7n));
    const r = await scan(mediator.keys, 'chain');
    const [m] = ours(r.matched, settlementId);
    expect(m.values).toBeDefined();
    await affirmSettlementMediator({
      settlementId,
      legId: 0,
      assetId: String(m.values!.assetId),
      amount: m.values!.amount,
      accept: false,
      polkadotApi: api,
      dart: createDirectDart(mediator.keys),
      submitTransaction: submitterFor(api, mediator.pair),
    });
    expect(await f.settlementStatus(settlementId)).toBe('Rejected');
    const again = await scan(mediator.keys, 'chain');
    const [still] = ours(again.matched, settlementId);
    expect(still).toBeDefined();
    const { confirmations } = await confirmOpenLegs(api, [
      {
        settlementId,
        legId: 0,
        bytes: still.leg.bytes,
        mediatorIndex: still.roleIndex,
      },
    ]);
    expect(confirmations[0]).toMatchObject({
      onChain: true,
      settlementStatus: 'Rejected',
      mediatorStatus: 'Rejected',
    });
    // Rejected: no decision row any more.
    expect(
      isDecisionRow({
        settlementId,
        legId: 0,
        role: 'mediator',
        roleIndex: still.roleIndex,
        read: 'yes',
        chain: {
          onChain: true,
          settlementStatus: confirmations[0].settlementStatus,
          mediatorStatus: confirmations[0].mediatorStatus,
        },
        fromChainCopy: false,
      } satisfies OversightLeg),
    ).toBe(false);
    // The sender takes its affirmation back, so later tests start from a spendable state.
    await revertSenderAffirmation(f.legParams(sender, settlementId, 7n));
  }, 300_000);

  /** The settlement carried to Finalized (test 7). */
  let finalizedRef: string | null = null;
  /** The settlement over the supply (test 5), for test 6's timing. */
  let overSupply: { settlementId: string; bytes: Uint8Array } | null = null;

  it('5. a leg over the supply: over the limit with the supply bound, read without one', async () => {
    let settlementId: string;
    try {
      ({ settlementId } = await f.settle(MINTED + 1n, 'over supply'));
    } catch (e) {
      const code = (e as { code?: string }).code;
      note(
        `a settlement over the supply was refused: ${String(code ?? (e as Error).name)} ${(e as Error).message}`,
      );
      throw e;
    }
    note(`a settlement of ${MINTED + 1n} (supply ${MINTED}) was created`);
    const bounded = await scan(auditor.keys, 'chain', MINTED);
    const [over] = ours(bounded.matched, settlementId);
    expect(over).toMatchObject({ role: 'auditor', read: 'over-limit' });
    expect(over.values).toBeUndefined();
    overSupply = { settlementId, bytes: over.leg.bytes };
    const unbounded = await scan(auditor.keys, 'chain', null);
    const [read] = ours(unbounded.matched, settlementId);
    expect(read).toMatchObject({ read: 'yes' });
    expect(read.values?.amount).toBe(MINTED + 1n);
    // The mediator is told so too, with its index.
    const asMediator = await scan(mediator.keys, 'chain', MINTED);
    const [mediated] = ours(asMediator.matched, settlementId);
    expect(mediated).toMatchObject({ role: 'mediator', read: 'over-limit' });
    expect(mediated.roleIndex).toBeDefined();
  }, 180_000);

  it('6. timing (recorded): a full scan with both bounds ends within 30 s', async () => {
    const b = await bounds();
    const r = await scan(auditor.keys, 'chain');
    note(
      `full chain scan as auditor, both bounds: ${r.scanned} legs in ${r.ms} ms (${(r.ms / Math.max(1, r.scanned)).toFixed(2)} ms/leg)`,
    );
    expect(r.ms).toBeLessThan(30_000);

    // Legs the auditor can't read: with and without maxAssetId.
    const strangerLegs: Uint8Array[] = [];
    await chainLegPages(api, { at: b.at })(async (page) => {
      for (const l of page.legs) {
        if (strangerLegs.length >= 25) return;
        if (!r.matched.some((m) => m.leg.settlementId === l.settlementId)) {
          strangerLegs.push(l.bytes);
        }
      }
    });
    const dart = createDirectDart(auditor.keys);
    const time = async (fn: () => Promise<unknown>) => {
      const started = performance.now();
      await fn();
      return performance.now() - started;
    };
    const withId = await time(() =>
      dart.readLegsAsKeyHolder({
        legs: strangerLegs,
        maxAmount: MINTED,
        maxAssetId: b.maxAssetId,
      }),
    );
    const withoutId = await time(() =>
      dart.readLegsAsKeyHolder({
        legs: strangerLegs,
        maxAmount: MINTED,
        maxAssetId: null,
      }),
    );
    const n = Math.max(1, strangerLegs.length);
    note(
      `a leg the key can't read (${strangerLegs.length} legs, maxAssetId ${b.maxAssetId}): ${(withId / n).toFixed(2)} ms/leg with maxAssetId, ${(withoutId / n).toFixed(2)} ms/leg without`,
    );

    // Reading amounts: 5 and MINTED + 1.
    const [small] = ours(r.matched, first);
    for (const [label, bytes, maxAmount] of [
      ['5, bound MINTED', small.leg.bytes, MINTED],
      ['5, unbounded', small.leg.bytes, null],
      ...(overSupply
        ? ([
            ['MINTED + 1, bound MINTED + 1', overSupply.bytes, MINTED + 1n],
            ['MINTED + 1, unbounded', overSupply.bytes, null],
          ] as const)
        : []),
    ] as const) {
      const ms = await time(() =>
        dart.decryptLegAsKeyHolder({
          legBytes: bytes,
          maxAmount,
          maxAssetId: b.maxAssetId,
        }),
      );
      note(`reading an amount of ${label}: ${ms.toFixed(1)} ms`);
    }
  }, 120_000);
  it.skipIf(!indexer)(
    "7. a finalized transfer's leg decrypts for its auditor and its mediator (M6)",
    async () => {
      const amount = 3n;
      const { settlementId } = await f.settle(amount, 'finalized');
      finalizedRef = settlementId;
      await affirmSettlementSender(f.legParams(sender, settlementId, amount));
      await affirmSettlementReceiver(
        f.legParams(receiver, settlementId, amount),
      );
      await f.mediate(settlementId, amount);
      expect(await f.settlementStatus(settlementId)).toBe('Executed');
      await claimAssets(f.legParams(receiver, settlementId));
      await updateSenderCounter(f.legParams(sender, settlementId));
      expect(await f.settlementStatus(settlementId)).toBe('Finalized');
      const onChain = await api.query.confidentialAssets.settlementLegs(
        settlementId,
        0,
      );
      expect(onChain.isNone).toBe(true);

      await waitForIndexerAtHead(indexer!, api);
      const indexed = await fetchSettlementLegs(indexer!, settlementId);
      expect(indexed?.status).toBe('Finalized');
      const bytes = legBytesFromIndexerHex(indexed!.legs[0].encryptedData);
      const b = await bounds();
      for (const [keys, role] of [
        [auditor.keys, 'auditor'],
        [mediator.keys, 'mediator'],
      ] as const) {
        const { leg, decryptedAs } = await decryptEncryptedLegLazily(
          0,
          bytes,
          createDirectDart(keys),
          { resolveBounds: async () => b },
        );
        expect(decryptedAs).toBe(role);
        expect(leg.roles).toContain(role);
        expect(leg.amount).toBe(String(amount));
        expect(leg.assetId).toBe(String(assetId));
      }
    },
    300_000,
  );
  it('8. a wrong check stops a decision before anything is sent', async () => {
    const r = await scan(mediator.keys, 'chain');
    const [m] = ours(r.matched, first);
    let sent = 0;
    const submit = submitterFor(api, mediator.pair);
    const err = await affirmSettlementMediator({
      settlementId: first,
      legId: 0,
      assetId: String(assetId),
      amount: m.values!.amount + 1n,
      accept: false,
      polkadotApi: api,
      dart: createDirectDart(mediator.keys),
      submitTransaction: (args) => {
        sent += 1;
        return submit(args);
      },
    }).catch((e: unknown) => e);
    expect(err).toMatchObject({
      name: 'DartWasmError',
      code: 'AmountMismatch',
    });
    expect(sent).toBe(0);
  }, 120_000);

  it("9. the console's scan: confirmed rows from the chain, a decision row for a pending leg", async () => {
    const { settlementId } = await f.settle(2n, 'console');
    for (const useIndexer of indexer ? [false, true] : [false]) {
      if (useIndexer) await waitForIndexerAtHead(indexer!, api);
      const info = useIndexer ? await readIndexerInfo(indexer!) : undefined;
      const result = await runOversightScan({
        polkadotApi: api,
        client: useIndexer ? indexer : null,
        lastProcessedHeight: info?.lastProcessedHeight,
        dart: createDirectDart(mediator.keys),
        genesisHash: api.genesisHash.toHex(),
        accountPublicKey: publicKeysOf(mediator.keys).accountPublicKey,
        maxAmount: MINTED,
      });
      const source = useIndexer ? 'indexer' : 'chain';
      note(
        `console scan as mediator (${source}): ${result.scanned} legs, ${result.legs.length} rows`,
      );
      const row = result.legs.find((l) => l.settlementId === settlementId);
      expect(row, source).toMatchObject({
        role: 'mediator',
        read: 'yes',
        fromChainCopy: false,
        chain: {
          onChain: true,
          settlementStatus: 'Pending',
          mediatorStatus: 'Pending',
        },
      });
      expect(row!.values?.amount).toBe(2n);
      expect(isDecisionRow(row!)).toBe(true);
      // The first settlement, accepted in test 3: a row, but no decision.
      const accepted = result.legs.find((l) => l.settlementId === first);
      expect(accepted && isDecisionRow(accepted)).toBe(false);
    }
  }, 240_000);
  it.skipIf(!indexer)(
    "10. the console's finished scan finds the finalized leg from the indexer, in bounded runs",
    async () => {
      expect(finalizedRef).not.toBeNull();
      await waitForIndexerAtHead(indexer!, api);
      const started = Date.now();
      const all = await runFinishedScan({
        client: indexer!,
        polkadotApi: api,
        dart: createDirectDart(auditor.keys),
        accountPublicKey: publicKeysOf(auditor.keys).accountPublicKey,
        maxAmount: MINTED,
      });
      note(
        `finished scan as auditor: ${all.scanned} legs, ${all.legs.length} rows, ${Date.now() - started} ms, complete ${all.complete}`,
      );
      expect(all.complete).toBe(true);
      const row = all.legs.find((l) => l.settlementId === finalizedRef);
      expect(row).toMatchObject({ role: 'auditor', read: 'yes' });
      expect(row!.values?.amount).toBe(3n);
      // A bounded run says where to continue, and the next run picks up after it.
      const first100 = await runFinishedScan({
        client: indexer!,
        polkadotApi: api,
        dart: createDirectDart(auditor.keys),
        accountPublicKey: publicKeysOf(auditor.keys).accountPublicKey,
        maxAmount: MINTED,
        max: 100,
      });
      expect(first100.complete).toBe(false);
      expect(first100.scanned).toBe(100);
      const rest = await runFinishedScan({
        client: indexer!,
        polkadotApi: api,
        dart: createDirectDart(auditor.keys),
        accountPublicKey: publicKeysOf(auditor.keys).accountPublicKey,
        maxAmount: MINTED,
        afterEventId: first100.lastEventId,
      });
      // At least: other runs may finalize more transfers in between.
      expect(first100.scanned + rest.scanned).toBeGreaterThanOrEqual(
        all.scanned,
      );
    },
    180_000,
  );
});
