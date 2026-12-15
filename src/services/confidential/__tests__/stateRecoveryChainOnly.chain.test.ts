// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// State recovery with the chain alone: no indexer code is loaded (the mocks below throw). After
// the history of fixtures/recovery.ts, each party's saved state is wiped and rebuilt from its
// key and the chain's public events; the transfer the receiver has not acted on is found in
// chain storage.
//
// The dev node keeps the state of about the last 256 blocks only: the file's history must stay
// inside that window (see the `note` lines in the run's log).
import { reportNote } from '@/test/chain/note';
import { describe, expect, it, vi } from 'vitest';
import { scanChainOpenLegs } from '../chainLegScan';
import { ChainSourceError, chainUpdateSource } from '../chainUpdateSource';
import { createDirectDart } from '../dartDirect';
import { readFinalizedBlock } from '../finalizedBlock';
import { affirmSettlementReceiver } from '../settlement';
import { recoveryFixture } from './fixtures/recovery';

vi.mock('@/services/indexer/indexerClient', () => {
  throw new Error('the indexer must not be loaded by chain-only recovery');
});

/** Measurements: written to stderr, which the run's log keeps. */
const note = reportNote('state recovery, chain only');

describe('state recovery from the chain alone', () => {
  const h = recoveryFixture({ name: 'chain-only recovery', symbol: 'BSVNO' });
  const { sender, receiver, expected, facts, recover, apply, onChain } = h;
  const party = { sender, receiver } as const;

  it('recovers both parties after a wipe with no indexer', async () => {
    for (const name of ['sender', 'receiver'] as const) {
      const p = party[name];
      p.store.clear();
      const started = Date.now();
      const steps: string[] = [];
      let blocks = 0;
      const finding = await recover(p, {
        indexer: null,
        onProgress: (s) => {
          if (steps.at(-1) !== s.step) steps.push(s.step);
          if (s.step === 'chain-index') blocks = s.blocksKnown;
        },
      });
      if (finding.kind !== 'found') {
        note(`${name}: ${JSON.stringify({ ...finding, progress: undefined })}`);
      }
      expect(finding.kind).toBe('found');
      if (finding.kind !== 'found') return;
      const finalized = await readFinalizedBlock(h.ctx.api);
      note(
        `${name}: ${finding.replayed} updates replayed in ${Date.now() - started} ms from the chain; ` +
          `${blocks} blocks with tree growth; history blocks ${h.marks.startBlock}..${h.marks.historyEndBlock}, ` +
          `finalized ${finalized.number} (${finalized.number - h.marks.startBlock} blocks after the start)`,
      );
      expect(steps).toContain('chain-index');
      expect(finding.relation).toBe('none');
      expect(finding.sourcesUsed).toEqual(['chain']);
      expect(apply(p, finding).kind).toBe('saved');
      const record = p.store.get(String(h.ctx.assetId))!;
      for (const flag of ['stale', 'pendingUnknown', 'pendingTx', 'shelved']) {
        expect(record).not.toHaveProperty(flag);
      }
      expect(facts(record)).toEqual(facts(expected[name]));
      const chain = await onChain(record);
      expect(chain.leaf).toBe(chain.commitment);
      expect(chain.spent).toBe(false);
    }
  }, 900_000);

  it('finds the waiting transfer from chain storage', async () => {
    const finalized = await readFinalizedBlock(h.ctx.api);
    const started = Date.now();
    const result = await scanChainOpenLegs({
      polkadotApi: h.ctx.api,
      dart: createDirectDart(receiver.keys),
      at: finalized.hash,
    });
    note(
      `chain leg scan: ${result.scanned} open legs in ${Date.now() - started} ms (${result.undecodable} unreadable, complete ${result.complete})`,
    );
    expect(result.found.filter((l) => l.settlementId === h.refs.three)).toEqual(
      [{ settlementId: h.refs.three, legId: 0, roles: ['receiver'] }],
    );
  }, 300_000);

  it('a state recovered from the chain alone can be spent', async () => {
    await h.mint(sender, 1n);
    expect(h.stateOf(sender).balance).toBe(facts(expected.sender).balance + 1n);
    await affirmSettlementReceiver(h.legParams(receiver, h.refs.three, 3n));
    expect(await h.legStatus(h.refs.three, 'Receiver')).toBe('Affirmed');
  }, 300_000);

  it('says when the node has pruned the history', async () => {
    const { api } = h.ctx;
    let pruned = false;
    try {
      await api.rpc.state.getStorage(
        api.query.confidentialAssets.nextAccountLeafIndex.key(),
        await api.rpc.chain.getBlockHash(1),
      );
    } catch {
      pruned = true;
    }
    if (!pruned) {
      note('the node keeps the state of block 1: history-pruned not tested');
      return;
    }
    const finalized = await readFinalizedBlock(api);
    // No leaf limit: a dev chain that many runs have grown past CHAIN_SOURCE_MAX_LEAVES would
    // stop at too-many-leaves before reaching the pruned blocks.
    const source = chainUpdateSource({
      polkadotApi: api,
      finalized,
      maxLeaves: 2n ** 63n,
    });
    const err = await source
      .lookup(['0x' + '00'.repeat(32)], { afterLeafIndex: 0n })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ChainSourceError);
    const failure = (err as ChainSourceError).failure;
    expect(failure.kind).toBe('history-pruned');
    if (failure.kind !== 'history-pruned') return;
    expect(failure.oldestStateBlock).toBeGreaterThan(0);
    note(
      `pruned: oldest state block ${failure.oldestStateBlock} (finalized ${finalized.number}, window ${finalized.number - failure.oldestStateBlock}), ${failure.missingLeaves} leaves out of reach, ${source.readsUsed} reads`,
    );
  }, 300_000);
});
