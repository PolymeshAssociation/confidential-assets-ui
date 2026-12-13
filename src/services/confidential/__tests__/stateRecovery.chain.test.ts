// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944) and the local SubQuery that indexes it (CHAIN_TEST_INDEXER_URL, default
// http://localhost:3001/graphql). Run with `pnpm test:chain`; excluded from `pnpm test`.
// Skipped, with the reason logged, when that indexer is unreachable, older than v20 or of
// another chain.
//
// State recovery with the indexer: after the history of fixtures/recovery.ts, each party's saved
// state is wiped (or replaced) and rebuilt from its key, the indexer and the chain.
import type { IndexerClient } from '@/services/indexer';
import { readIndexerInfo } from '@/services/indexer';
// Not re-exported from '@/test/chain': the state health tests import that and refuse to load
// any indexer code.
import {
  TransactionError,
  TransactionOutcomeUnknownError,
} from '@/services/transaction/outcome';
import { probeIndexer, waitForIndexerAtHead } from '@/test/chain/indexer';
import { reportNote } from '@/test/chain/note';
import type { AccountAssetStateRecord, ShelvedUpdate } from '@/types/asset';
import { base64Encode } from '@polkadot/util-crypto';
import { describe, expect, it } from 'vitest';
import { createDirectDart } from '../dartDirect';
import { readFinalizedBlock } from '../finalizedBlock';
import { mintConfidentialAsset } from '../mintAsset';
import { affirmSettlementReceiver } from '../settlement';
import { runTransferScan } from '../transferScan';
import { recoveryFixture } from './fixtures/recovery';

/** Measurements: written to stderr, which the run's log keeps. */
const note = reportNote('state recovery');

const indexer: IndexerClient | null = await probeIndexer();

describe.skipIf(!indexer)('state recovery with the indexer', () => {
  const client = indexer as IndexerClient;
  const h = recoveryFixture({ name: 'recovery', symbol: 'BSVNC' });
  const { sender, receiver, expected, facts, recover, apply, onChain } = h;
  const party = { sender, receiver } as const;

  /** A client that passes every query on, after `edit` changed the updates it returns. */
  const editingClient = (
    edit: (
      nodes: {
        kind: string;
        amount: string | null;
        leaf: { leafIndex: string; value: string } | null;
      }[],
    ) => unknown[],
  ): IndexerClient => ({
    query: async <T>(
      document: string,
      variables?: Record<string, unknown>,
      opts?: { signal?: AbortSignal },
    ): Promise<T> => {
      const data = await client.query<Record<string, unknown>>(
        document,
        variables,
        opts,
      );
      const updates = data.confidentialAccountStateUpdates as
        | { nodes: Parameters<typeof edit>[0] }
        | undefined;
      if (updates) updates.nodes = edit(updates.nodes) as typeof updates.nodes;
      return data as T;
    },
  });

  it('recovers both parties after a wipe', async () => {
    await waitForIndexerAtHead(client, h.ctx.api);
    for (const name of ['sender', 'receiver'] as const) {
      const p = party[name];
      p.store.clear();
      const started = Date.now();
      const finding = await recover(p, { indexer: client });
      expect(finding.kind).toBe('found');
      if (finding.kind !== 'found') return;
      note(
        `${name}: ${finding.replayed} updates replayed in ${Date.now() - started} ms (indexer)`,
      );
      expect(finding.relation).toBe('none');
      expect(finding.sourcesUsed).toEqual(['indexer']);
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
  }, 600_000);

  it('a forged indexer row costs time, not correctness', async () => {
    const lying = editingClient((nodes) =>
      nodes.map((n) =>
        n.kind === 'AssetMinting' && n.amount === '23'
          ? { ...n, amount: '24' }
          : n,
      ),
    );
    const finding = await recover(sender, {
      indexer: lying,
      readState: () => null,
      resolve: async () => [],
    });
    expect(finding.kind).toBe('found');
    if (finding.kind !== 'found') return;
    expect(finding.recovered.commitment).toBe(
      facts(expected.sender).commitment,
    );
    expect(finding.sourcesUsed).toEqual(['indexer', 'chain']);
    note(
      `forged row: ${finding.replayedFrom.indexer} from the indexer, ${finding.replayedFrom.chain} from the chain`,
    );
  }, 600_000);

  it('an indexer that hides the last update is caught by the nullifier check', async () => {
    const last = expected.sender.leafIndex;
    const hiding = editingClient((nodes) =>
      nodes.filter((n) => n.leaf?.leafIndex !== last),
    );
    const finding = await recover(sender, {
      indexer: hiding,
      readState: () => null,
      resolve: async () => [],
    });
    expect(finding.kind).toBe('found');
    if (finding.kind !== 'found') return;
    expect(finding.recovered.commitment).toBe(
      facts(expected.sender).commitment,
    );
    expect(finding.sourcesUsed).toEqual(['indexer', 'chain']);
    expect(finding.replayedFrom.chain).toBe(1);
  }, 600_000);

  it('finds the transfer the receiver has not acted on', async () => {
    const info = await readIndexerInfo(client);
    const { discovered } = await runTransferScan({
      client,
      polkadotApi: h.ctx.api,
      dart: createDirectDart(receiver.keys),
      genesisHash: h.ctx.api.genesisHash.toHex(),
      accountPublicKey: h.accountOf(receiver),
      lastProcessedHeight: info.lastProcessedHeight,
    });
    expect(
      discovered.filter((d) => d.settlementId === h.refs.three),
    ).toMatchObject([{ roles: ['receiver'] }]);
  }, 300_000);

  it('verify leaves a healthy state untouched', async () => {
    for (const p of [sender, receiver]) {
      const before = JSON.stringify(p.store.get(String(h.ctx.assetId)));
      const finding = await recover(p, { indexer: client, mode: 'verify' });
      expect(finding.kind).toBe('found');
      if (finding.kind !== 'found') return;
      expect(finding.relation).toBe('same');
      expect(finding.startedFrom).toBe('registration');
      expect(apply(p, finding, { mode: 'verify' }).kind).toBe('kept');
      expect(JSON.stringify(p.store.get(String(h.ctx.assetId)))).toBe(before);
    }
  }, 600_000);

  /** The sender's record from before its last mint (test "a recovered state can be spent"). */
  let backup: AccountAssetStateRecord;

  it('a recovered state can be spent', async () => {
    backup = h.stored(sender);
    await h.mint(sender, 1n);
    expect(h.stateOf(sender).balance).toBe(facts(expected.sender).balance + 1n);
    await affirmSettlementReceiver(h.legParams(receiver, h.refs.three, 3n));
    expect(await h.legStatus(h.refs.three, 'Receiver')).toBe('Affirmed');
  }, 300_000);

  it('brings a restored backup up to date, starting from it', async () => {
    const current = h.stored(sender);
    sender.store.set(backup.assetId, backup);
    await waitForIndexerAtHead(client, h.ctx.api);
    const finding = await recover(sender, { indexer: client });
    // The resolver marked it stale first.
    expect(sender.store.get(backup.assetId)?.stale).toBe(true);
    expect(finding.kind).toBe('found');
    if (finding.kind !== 'found') return;
    expect(finding.startedFrom).toBe('local');
    expect(finding.replayed).toBe(1);
    expect(finding.relation).toBe('behind');
    expect(finding.behindBy).toBe(1);
    expect(apply(sender, finding).kind).toBe('saved');
    expect(facts(h.stored(sender))).toEqual(facts(current));
  }, 600_000);

  it('asks before dropping a held update', async () => {
    const current = h.stored(sender);
    const shelf: ShelvedUpdate = {
      stateBytes: backup.stateBytes,
      commitment: '0x' + '5a'.repeat(32),
      kind: 'AssetMinting',
      rootBlock: null,
      shelvedAt: Date.now(),
    };
    const held: AccountAssetStateRecord = {
      ...backup,
      stale: true,
      shelved: [shelf],
    };
    sender.store.set(held.assetId, held);
    const finding = await recover(sender, { indexer: client });
    expect(finding.kind).toBe('found');
    if (finding.kind !== 'found') return;
    expect(finding.relation).toBe('behind-with-held');
    expect(apply(sender, finding)).toEqual({
      kind: 'needs-confirmation',
      danger: false,
    });
    expect(sender.store.get(held.assetId)).toBe(held);
    expect(apply(sender, finding, { confirmed: true }).kind).toBe('saved');
    expect(h.stored(sender).shelved).toBeUndefined();
    expect(facts(h.stored(sender))).toEqual(facts(current));
  }, 600_000);

  it('leaves a state with an unknown outcome alone', async () => {
    // A mint that is signed but never sent: flagged, with an era far from its end.
    const lost = async ({
      onSigned,
    }: {
      onSigned?: (info: { mortalUntilBlock: number }) => void;
    }) => {
      const finalized = await readFinalizedBlock(h.ctx.api);
      onSigned?.({ mortalUntilBlock: finalized.number + 1000 });
      throw new TransactionError({ stage: 'lost', error: 'test' });
    };
    await expect(
      mintConfidentialAsset({
        did: sender.did,
        amount: 4n,
        record: h.stored(sender),
        polkadotApi: h.ctx.api,
        dart: createDirectDart(sender.keys),
        submitTransaction: lost as never,
        persistState: h.persistFor(sender),
      }),
    ).rejects.toBeInstanceOf(TransactionOutcomeUnknownError);
    const flagged = h.stored(sender);
    expect(flagged.pendingUnknown).toBe(true);
    const finding = await recover(sender, { indexer: client });
    expect(finding.kind).toBe('found');
    if (finding.kind !== 'found') return;
    expect(finding.relation).toBe('same-with-pending');
    expect(apply(sender, finding).kind).toBe('kept');
    expect(h.stored(sender)).toBe(flagged);
  }, 600_000);

  it('replaces unsupported bytes', async () => {
    const garbage: AccountAssetStateRecord = {
      ...h.stored(receiver),
      stateBytes: base64Encode(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])),
    };
    receiver.store.set(garbage.assetId, garbage);
    await waitForIndexerAtHead(client, h.ctx.api);
    const finding = await recover(receiver, { indexer: client });
    expect(finding.kind).toBe('found');
    if (finding.kind !== 'found') return;
    expect(finding.relation).toBe('unusable');
    expect(apply(receiver, finding).kind).toBe('saved');
    const chain = await onChain(h.stored(receiver));
    expect(chain.leaf).toBe(chain.commitment);
    expect(chain.spent).toBe(false);
  }, 600_000);

  it('notes the history the file built', () => {
    note(
      `history: blocks ${h.marks.startBlock} to ${h.marks.historyEndBlock} (${h.marks.historyEndBlock - h.marks.startBlock} blocks)`,
    );
    expect(h.marks.historyEndBlock).toBeGreaterThan(h.marks.startBlock);
  });
});
