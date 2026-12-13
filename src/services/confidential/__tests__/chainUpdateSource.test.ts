import { describe, expect, it, vi } from 'vitest';
import type { ChainNode, NodeEvent } from '../chainUpdateSource';
import {
  CHAIN_SOURCE_CONCURRENCY,
  ChainSourceError,
  chainUpdateSource,
  decodeU64Le,
  parseAccountStateUpdated,
  parseSettlementCreated,
} from '../chainUpdateSource';

// The chain source must work, and load, with no indexer at all.
vi.mock('@/services/indexer/indexerClient', () => {
  throw new Error('the indexer must not be loaded by the chain source');
});

const F = 1000;
const hashOf = (block: number) => '0x' + block.toString(16).padStart(64, '0');
const blockOf = (hash: string) => parseInt(hash.slice(2), 16);
const nullifier = (leaf: number) =>
  '0x' + 'a1' + leaf.toString(16).padStart(62, '0');
const commitment = (leaf: number) =>
  '0x' + 'c0' + leaf.toString(16).padStart(62, '0');
const settlementRef = (n: number) =>
  '0x' + 'e' + n.toString(16).padStart(63, '0');
const LEG = '0x' + '77'.repeat(30);

type Kind = 'AssetMinting' | 'SenderAffirmation' | 'ReceiverAffirmation';

interface Growth {
  block: number;
  kinds: Kind[];
}

/** A u64 as the node stores it: 8 bytes, little-endian. */
const u64Le = (n: number) => {
  let hex = '';
  let v = BigInt(n);
  for (let i = 0; i < 8; i++) {
    hex += (v & 0xffn).toString(16).padStart(2, '0');
    v >>= 8n;
  }
  return '0x' + hex;
};

/**
 * A fake node: the account tree grows by one leaf per kind in each `growth` block; leaf `i` is
 * `commitment(i)` and spends `nullifier(i)`. Every request is logged.
 */
function fakeNode(
  growth: Growth[],
  options: {
    discardedBelow?: number;
    storageError?: (block: number) => Error | undefined;
    legAt?: (block: number) => string | null;
    createdLegs?: Map<number, { ref: string; legs: string[] }>;
    delayMs?: number;
  } = {},
) {
  const log: { method: string; args: unknown[] }[] = [];
  const events = new Map<number, NodeEvent[]>();
  const nextAfter = new Map<number, number>();
  let leaf = 0;
  for (const g of [...growth].sort((a, b) => a.block - b.block)) {
    const list: NodeEvent[] = [];
    for (const kind of g.kinds) {
      const action =
        kind === 'AssetMinting'
          ? {
              assetMinting: {
                account: '0x' + '11'.repeat(32),
                assetId: 7,
                amount: 5,
                nullifier: nullifier(leaf),
              },
            }
          : {
              [kind.charAt(0).toLowerCase() + kind.slice(1)]: {
                nullifier: nullifier(leaf),
                legRef: { settlement: settlementRef(leaf), legId: 0 },
              },
            };
      list.push({
        section: 'confidentialAssets',
        method: 'AccountStateUpdated',
        data: [leaf, commitment(leaf), action],
      });
      leaf += 1;
    }
    const created = options.createdLegs?.get(g.block);
    if (created) {
      list.push({
        section: 'confidentialAssets',
        method: 'SettlementCreated',
        data: [created.ref, '0x', g.block - 1, created.legs],
      });
    }
    list.push({ section: 'system', method: 'ExtrinsicSuccess', data: [{}] });
    events.set(g.block, list);
    nextAfter.set(g.block, leaf);
  }
  const nextAt = (block: number) => {
    let n = 0;
    for (const [b, v] of nextAfter) if (b <= block) n = Math.max(n, v);
    return n;
  };
  let inFlight = 0;
  let maxInFlight = 0;
  const call = async <T>(method: string, args: unknown[], fn: () => T) => {
    log.push({ method, args });
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      if (options.delayMs !== undefined) {
        await new Promise((r) => setTimeout(r, options.delayMs));
      }
      return fn();
    } finally {
      inFlight -= 1;
    }
  };
  const discarded = (block: number) => {
    if (options.discardedBelow !== undefined && block < options.discardedBelow)
      throw new Error(
        '4003: Client error: Api called for an unknown Block: State already discarded for 0x00',
      );
  };
  const node: ChainNode = {
    nextLeafKey: '0xnextleafkey',
    blockHash: (block) => call('blockHash', [block], () => hashOf(block)),
    storage: (key, at) =>
      call('storage', [key, at], () => {
        const block = blockOf(at);
        discarded(block);
        const err = options.storageError?.(block);
        if (err) throw err;
        return u64Le(nextAt(block));
      }),
    events: (at) =>
      call('events', [at], () => {
        discarded(blockOf(at));
        return events.get(blockOf(at)) ?? [];
      }),
    settlementLeg: (at, ref, legId) =>
      call('settlementLeg', [at, ref, legId], () => {
        discarded(blockOf(at));
        return options.legAt ? options.legAt(blockOf(at)) : null;
      }),
  };
  return {
    node,
    log,
    maxInFlight: () => maxInFlight,
    eventsRead: () =>
      log
        .filter((r) => r.method === 'events')
        .map((r) => blockOf(r.args[0] as string)),
  };
}

const finalized = { hash: hashOf(F), number: F, now: 0n };
const source = (
  node: ChainNode,
  extra: Partial<Parameters<typeof chainUpdateSource>[0]> = {},
) => chainUpdateSource({ node, finalized, retryDelayMs: 0, ...extra });

/** Growth at blocks 3 (5 leaves: 0–4), 7 (5, 6), 8 (7) and 400 (8–10). */
const GROWTH: Growth[] = [
  { block: 3, kinds: Array(5).fill('AssetMinting') as Kind[] },
  { block: 7, kinds: ['AssetMinting', 'AssetMinting'] },
  { block: 8, kinds: ['AssetMinting'] },
  { block: 400, kinds: ['AssetMinting', 'AssetMinting', 'AssetMinting'] },
];

describe('chainUpdateSource', () => {
  it('finds exactly the blocks where the tree grew above the start leaf', async () => {
    const fake = fakeNode(GROWTH);
    const found = await source(fake.node).lookup(
      [nullifier(5), nullifier(6), nullifier(7), nullifier(8)],
      { afterLeafIndex: 4n },
    );
    expect(fake.eventsRead().sort((a, b) => a - b)).toEqual([7, 8, 400]);
    expect([...found.keys()]).toEqual([
      nullifier(5),
      nullifier(6),
      nullifier(7),
      nullifier(8),
    ]);
    expect(found.get(nullifier(7))).toMatchObject({
      kind: 'AssetMinting',
      amount: '5',
      leafIndex: '7',
      id: '0000000007',
      commitment: commitment(7),
      block: 8,
      atMs: null,
    });
  });

  it('skips ranges whose leaves are all at or below the start leaf', async () => {
    const fake = fakeNode(GROWTH);
    const found = await source(fake.node).lookup([nullifier(7), nullifier(9)], {
      afterLeafIndex: 7n,
    });
    expect(fake.eventsRead()).toEqual([400]);
    // Leaf 7 is the start's own: not returned.
    expect([...found.keys()]).toEqual([nullifier(9)]);
  });

  it('reads the same blocks whatever nullifiers are asked for', async () => {
    const a = fakeNode(GROWTH);
    const b = fakeNode(GROWTH);
    await source(a.node).lookup([nullifier(5)], { afterLeafIndex: 4n });
    await source(b.node).lookup([nullifier(9), '0x' + 'ff'.repeat(32)], {
      afterLeafIndex: 4n,
    });
    expect(a.log).toEqual(b.log);
  });

  it('never sends a nullifier or a commitment to the node', async () => {
    const fake = fakeNode(GROWTH);
    const asked = [nullifier(5), nullifier(9)];
    await source(fake.node).lookup(asked, { afterLeafIndex: 4n });
    const sent = JSON.stringify(fake.log);
    for (let i = 0; i < 11; i++) {
      expect(sent).not.toContain(nullifier(i).slice(2));
      expect(sent).not.toContain(commitment(i).slice(2));
    }
  });

  it('reports history-pruned with the oldest block and the number of leaves out of reach', async () => {
    const fake = fakeNode(GROWTH, { discardedBelow: 700 });
    const err = await source(fake.node)
      .lookup([nullifier(5)], { afterLeafIndex: 4n })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ChainSourceError);
    expect((err as ChainSourceError).failure).toEqual({
      kind: 'history-pruned',
      oldestStateBlock: 700,
      // Leaves 5 to 10 were all inserted before block 700.
      missingLeaves: '6',
    });
  });

  it('works on a pruning node when the leaves needed are recent', async () => {
    const fake = fakeNode(GROWTH, { discardedBelow: 300 });
    const found = await source(fake.node).lookup([nullifier(8)], {
      afterLeafIndex: 7n,
    });
    expect(found.get(nullifier(8))?.block).toBe(400);
  });

  it('treats another error as a transport error, retries, then rethrows', async () => {
    const fake = fakeNode(GROWTH, {
      storageError: (block) =>
        block === F ? new Error('WebSocket is not connected') : undefined,
    });
    const err = await source(fake.node, { retries: 3 })
      .lookup([nullifier(5)], { afterLeafIndex: 4n })
      .catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(ChainSourceError);
    expect((err as Error).message).toBe('WebSocket is not connected');
    expect(
      fake.log.filter((r) => r.method === 'storage' && r.args[1] === hashOf(F)),
    ).toHaveLength(4);
  });

  it('recovers from a transport error within its retries', async () => {
    let failures = 2;
    const fake = fakeNode(GROWTH, {
      storageError: (block) =>
        block === F && failures-- > 0 ? new Error('timeout') : undefined,
    });
    const found = await source(fake.node).lookup([nullifier(5)], {
      afterLeafIndex: 4n,
    });
    expect(found.size).toBe(1);
  });

  it('refuses more than CHAIN_SOURCE_MAX_LEAVES', async () => {
    const fake = fakeNode(GROWTH);
    const err = await source(fake.node, { maxLeaves: 3n })
      .lookup([nullifier(5)], { afterLeafIndex: 4n })
      .catch((e: unknown) => e);
    expect((err as ChainSourceError).failure).toEqual({
      kind: 'too-many-leaves',
      leaves: '6',
    });
    expect(fake.eventsRead()).toEqual([]);
  });

  it('stops at the read budget and resumes from what it has', async () => {
    const fake = fakeNode(GROWTH);
    const s = source(fake.node, { maxReads: 12, concurrency: 1 });
    let found: Map<string, unknown> | undefined;
    let budgetStops = 0;
    for (let i = 0; i < 20 && !found; i++) {
      try {
        found = await s.lookup([nullifier(5), nullifier(10)], {
          afterLeafIndex: 4n,
        });
      } catch (e) {
        expect((e as ChainSourceError).failure.kind).toBe('read-budget');
        budgetStops += 1;
      }
    }
    expect(budgetStops).toBeGreaterThan(0);
    expect(found?.size).toBe(2);
    // Nothing was read twice: the index and the block reads are kept between lookups.
    const events = fake.eventsRead();
    expect(new Set(events).size).toBe(events.length);
    const storage = fake.log
      .filter((r) => r.method === 'storage')
      .map((r) => r.args[1]);
    expect(new Set(storage).size).toBe(storage.length);
  });

  it('does not read again for a later lookup above the covered leaf', async () => {
    const fake = fakeNode(GROWTH);
    const s = source(fake.node);
    await s.lookup([nullifier(5)], { afterLeafIndex: 4n });
    const reads = fake.log.length;
    await s.lookup([nullifier(9)], { afterLeafIndex: 8n });
    expect(fake.log.length).toBe(reads);
    expect(s.readsUsed).toBe(reads);
  });

  it(`at most CHAIN_SOURCE_CONCURRENCY reads are in flight`, async () => {
    const many: Growth[] = Array.from({ length: 30 }, (_, i) => ({
      block: 10 + i * 30,
      kinds: ['AssetMinting'],
    }));
    const fake = fakeNode(many, { delayMs: 2 });
    await source(fake.node).lookup([nullifier(3)], { afterLeafIndex: 0n });
    expect(fake.maxInFlight()).toBeLessThanOrEqual(CHAIN_SOURCE_CONCURRENCY);
    expect(fake.maxInFlight()).toBeGreaterThan(1);
  });

  describe('leg bytes', () => {
    const legGrowth: Growth[] = [
      { block: 3, kinds: ['AssetMinting'] },
      { block: 50, kinds: ['SenderAffirmation', 'ReceiverAffirmation'] },
    ];
    const legReads = (log: { method: string; args: unknown[] }[]) =>
      log
        .filter((r) => r.method === 'settlementLeg')
        .map((r) => blockOf(r.args[0] as string));

    it('reads a leg from storage at the finalized block', async () => {
      const fake = fakeNode(legGrowth, {
        legAt: (block) => (block === F ? LEG : null),
      });
      const found = await source(fake.node).lookup([nullifier(1)], {
        afterLeafIndex: 0n,
      });
      expect(found.get(nullifier(1))?.leg?.encryptedData).toBe(LEG);
      expect(legReads(fake.log)).toEqual([F]);
    });

    it('else at the parent block', async () => {
      const fake = fakeNode(legGrowth, {
        legAt: (block) => (block === 49 ? LEG : null),
      });
      const found = await source(fake.node).lookup([nullifier(1)], {
        afterLeafIndex: 0n,
      });
      expect(found.get(nullifier(1))?.leg?.encryptedData).toBe(LEG);
      expect(legReads(fake.log)).toEqual([F, 49]);
    });

    it('else from SettlementCreated in the same block', async () => {
      const fake = fakeNode(legGrowth, {
        createdLegs: new Map([[50, { ref: settlementRef(1), legs: [LEG] }]]),
      });
      const found = await source(fake.node).lookup([nullifier(1)], {
        afterLeafIndex: 0n,
      });
      expect(found.get(nullifier(1))?.leg?.encryptedData).toBe(LEG);
      expect(legReads(fake.log)).toEqual([F, 49]);
    });

    it('reads no leg for a kind that moves no amount, and leaves a missing one empty', async () => {
      const fake = fakeNode(legGrowth);
      const found = await source(fake.node).lookup(
        [nullifier(1), nullifier(2)],
        { afterLeafIndex: 0n },
      );
      expect(found.get(nullifier(1))?.leg?.encryptedData).toBe('');
      expect(found.get(nullifier(2))?.kind).toBe('ReceiverAffirmation');
      // One leg asked for (the sender's), at F and at the parent block.
      expect(legReads(fake.log)).toEqual([F, 49]);
    });
  });
});

describe('event parsing', () => {
  it('parses each of the nine kinds, and skips a registration', () => {
    const n = nullifier(1);
    const legRef = { settlement: settlementRef(1), legId: 2 };
    expect(
      parseAccountStateUpdated(
        [
          9,
          commitment(9),
          { accountAssetRegistration: { account: n, assetId: 1, counter: 0 } },
        ],
        5,
      ),
    ).toBe('registration');
    expect(
      parseAccountStateUpdated(
        [
          '0x0a',
          commitment(10),
          {
            assetMinting: {
              account: n,
              assetId: 1,
              amount: '0x0de0b6b3a7640000',
              nullifier: n,
            },
          },
        ],
        5,
      ),
    ).toMatchObject({
      kind: 'AssetMinting',
      amount: '1000000000000000000',
      leafIndex: '10',
      leg: null,
    });
    for (const kind of [
      'SenderAffirmation',
      'ReceiverAffirmation',
      'SenderUpdateCounter',
      'ReceiverClaim',
      'SenderRevertAffirmation',
      'ReceiverRevertAffirmation',
      'InstantSenderAffirmation',
      'InstantReceiverAffirmation',
    ]) {
      const key = kind.charAt(0).toLowerCase() + kind.slice(1);
      expect(
        parseAccountStateUpdated(
          [11, commitment(11), { [key]: { nullifier: n, legRef } }],
          6,
        ),
      ).toEqual({
        id: '0000000011',
        kind,
        nullifier: n,
        amount: null,
        leafIndex: '11',
        commitment: commitment(11),
        leg: {
          settlementId: settlementRef(1),
          legId: 2,
          encryptedData: '',
          settlementStatus: 'Unknown',
          memo: null,
        },
        block: 6,
        atMs: null,
        extrinsicHash: null,
        call: null,
      });
    }
  });

  it('refuses malformed data', () => {
    expect(parseAccountStateUpdated(null, 1)).toBeNull();
    expect(parseAccountStateUpdated([1, 'x', {}], 1)).toBeNull();
    expect(
      parseAccountStateUpdated(
        [1, commitment(1), { senderAffirmation: { nullifier: 'nope' } }],
        1,
      ),
    ).toBeNull();
    expect(parseSettlementCreated([settlementRef(1), '0x', 1, [5]])).toBeNull();
    expect(parseSettlementCreated([settlementRef(1), '0x', 1, [LEG]])).toEqual({
      settlementRef: settlementRef(1),
      legs: [LEG],
    });
  });

  it('decodes nextAccountLeafIndex as a little-endian u64', () => {
    expect(decodeU64Le('0x')).toBe(0n);
    expect(decodeU64Le('0x6608000000000000')).toBe(2150n);
    expect(() => decodeU64Le('0x66')).toThrow();
  });
});
