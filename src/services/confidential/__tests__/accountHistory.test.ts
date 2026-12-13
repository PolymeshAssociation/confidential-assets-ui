import type { IndexedUpdate, IndexerClient } from '@/services/indexer';
import updatesFixture from '@/services/indexer/__tests__/fixtures/updates-by-prefix.json';
import type { ApiPromise } from '@polkadot/api';
import { nullifierPrefix } from '@polymesh/dart-wasm';
import { describe, expect, it, vi } from 'vitest';
import {
  HISTORY_BATCH,
  HistoryUnavailableError,
  activityDirection,
  prefixOf,
  walkAccountHistory,
} from '../accountHistory';
import { chainLeavesReader } from '../chainRegistration';
import type { HistoryUpdateInput } from '../dartApi';
import type { UpdateSource } from '../updateSource';
import { indexerUpdateSource } from '../updateSource';

/** The nullifier the state publishes at its `i`-th change. */
const nullifier = (i: number) =>
  '0x' +
  ((i * 997 + 13) % 65536).toString(16).padStart(4, '0') +
  i.toString(16).padStart(60, '0');
const commitment = (i: number) => '0x' + i.toString(16).padStart(64, '0');
const LEG_HEX = '0x' + '22'.repeat(40);

interface ChainUpdate {
  kind: string;
  amount?: string;
  /** Overrides the commitment the indexer reports (a wrong row); the chain keeps its own. */
  commitment?: string;
  /** The chain has no leaf at this update's index. */
  notOnChain?: boolean;
  leg?: boolean;
}

/**
 * A fake chain of `updates` for one account: update `i` publishes `nullifier(i)` and inserts
 * `commitment(i + 1)` at leaf `1000 + i`; the registration is `commitment(0)` at leaf 999. The
 * client serves the updates by prefix, newest first, recording the prefixes; `chainLeaves` reads
 * the chain's own leaves, recording the indices.
 */
function fakeChain(updates: ChainUpdate[], registrationLeaf = commitment(0)) {
  const asked: number[][] = [];
  const leavesAsked: bigint[][] = [];
  const leaves = new Map<bigint, string>([[999n, registrationLeaf]]);
  updates.forEach((u, i) => {
    if (!u.notOnChain) leaves.set(BigInt(1000 + i), commitment(i + 1));
  });
  const chainLeaves = async (indices: bigint[]) => {
    leavesAsked.push(indices);
    return indices.map((i) => leaves.get(i) ?? null);
  };
  const rows = updates.map((u, i) => ({
    id: String(1000 + i).padStart(10, '0'),
    kind: u.kind,
    nullifier: nullifier(i),
    amount: u.amount ?? null,
    leaf: {
      leafIndex: String(1000 + i),
      value: u.commitment ?? commitment(i + 1),
    },
    leg: u.leg
      ? {
          settlementId: '0x' + 'ab'.repeat(32),
          legId: 0,
          encryptedData: LEG_HEX,
          settlement: { status: 'Pending', memo: 'm' },
        }
      : null,
    createdEvent: {
      block: { blockId: 100 + i, datetime: '2026-12-11T20:00:00' },
      extrinsic: { extrinsicHash: '0xee', callIdText: 'call' },
    },
  }));
  const client: IndexerClient = {
    query: async <T>(
      _document: string,
      variables: Record<string, unknown> = {},
    ): Promise<T> => {
      const prefixes = variables.prefixes as number[];
      asked.push(prefixes);
      const nodes = rows
        .filter((r) => prefixes.includes(prefixOf(r.nullifier)))
        .reverse();
      return {
        confidentialAccountStateUpdates: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes,
        },
      } as T;
    },
  };
  return { client, asked, chainLeaves, leavesAsked };
}

/**
 * A fake worker whose state is its position `i`; it accepts update `i` if it inserts
 * `commitment(i + 1)`, or `alsoAccept` (a forged commitment that matches a forged amount).
 */
function fakeDart(startCommitment = commitment(0), alsoAccept?: string) {
  const applied: HistoryUpdateInput[][] = [];
  const state = (i: number, balance: bigint) => ({
    stateBytes: new Uint8Array([i, Number(balance)]),
    commitment: commitment(i),
    nullifiers: Array.from({ length: HISTORY_BATCH }, (_, k) =>
      nullifier(i + k),
    ),
  });
  const dart = {
    historyStart: vi.fn(async () => ({
      ...state(0, 0n),
      commitment: startCommitment,
    })),
    historyApply: vi.fn(
      async ({
        stateBytes,
        updates,
      }: {
        stateBytes: Uint8Array;
        updates: HistoryUpdateInput[];
      }) => {
        applied.push(updates);
        let i = stateBytes[0];
        let balance = BigInt(stateBytes[1]);
        const rows = [];
        let stoppedAt: { index: number; code: string } | undefined;
        for (const [index, u] of updates.entries()) {
          if (u.kind === ('Unknown' as never)) {
            stoppedAt = { index, code: 'UnknownTransitionKind' };
            break;
          }
          if (
            u.newCommitment !== commitment(i + 1) &&
            u.newCommitment !== alsoAccept
          ) {
            stoppedAt = { index, code: 'CommitmentMismatch' };
            break;
          }
          const amount =
            u.amount ??
            (u.legBytes && u.kind !== 'ReceiverAffirmation' ? 3n : undefined);
          if (activityDirection(u.kind) === 'in') balance += amount ?? 0n;
          if (activityDirection(u.kind) === 'out') balance -= amount ?? 0n;
          i += 1;
          rows.push({
            ...(amount !== undefined ? { amount } : {}),
            ...(u.legBytes
              ? {
                  leg: {
                    role: 'Sender' as const,
                    assetId: 7,
                    amount: 3n,
                    receiver: '0xrecv',
                  },
                }
              : {}),
            balanceAfter: balance,
            counterAfter: 0,
          });
        }
        return {
          ...state(i, balance),
          applied: rows,
          ...(stoppedAt ? { stoppedAt } : {}),
          balance,
          counter: 0,
        };
      },
    ),
  };
  return { dart, applied };
}

const REGISTRATION = {
  did: '0x' + '42'.repeat(32),
  counter: 0,
  commitment: commitment(0),
  leafIndex: '999',
  block: 99,
  atMs: 0,
};

describe('walkAccountHistory', () => {
  it('stops before any update query when the registration does not match', async () => {
    const { client, asked, chainLeaves } = fakeChain([]);
    const { dart } = fakeDart(commitment(77));
    await expect(
      walkAccountHistory({
        source: indexerUpdateSource(client),
        dart,
        chainLeaves,
        assetId: 7,
        registration: REGISTRATION,
        finalizedNumber: 1000,
      }),
    ).rejects.toBeInstanceOf(HistoryUnavailableError);
    expect(asked).toEqual([]);
  });

  it('replays the updates in nullifier order and ends at the first missing one', async () => {
    const { client, asked, chainLeaves } = fakeChain([
      { kind: 'AssetMinting', amount: '100' },
      { kind: 'AssetMinting', amount: '23' },
      { kind: 'SenderAffirmation', leg: true },
    ]);
    const { dart, applied } = fakeDart();
    const { rows, end, checkpoint } = await walkAccountHistory({
      source: indexerUpdateSource(client),
      dart,
      chainLeaves,
      assetId: 7,
      registration: REGISTRATION,
      finalizedNumber: 101,
    });
    expect(asked[0]).toEqual([
      ...new Set(
        Array.from({ length: HISTORY_BATCH }, (_, k) => prefixOf(nullifier(k))),
      ),
    ]);
    expect(applied.flat().map((u) => u.kind)).toEqual([
      'AssetMinting',
      'AssetMinting',
      'SenderAffirmation',
    ]);
    // 40 payload bytes and a one-byte compact length.
    expect(applied.flat()[2].legBytes).toHaveLength(41);
    expect(end).toBe('latest');
    expect(
      rows.map((r) => [r.kind, r.amount, r.balanceAfter, r.direction]),
    ).toEqual([
      ['AccountAssetRegistration', null, '0', 'none'],
      ['AssetMinting', '100', '100', 'in'],
      ['AssetMinting', '23', '123', 'in'],
      ['SenderAffirmation', '3', '120', 'out'],
    ]);
    expect(rows.map((r) => r.final)).toEqual([true, true, true, false]);
    expect(rows[1].public.mintAmount).toBe('100');
    expect(rows[3].leg?.counterpartyEncryptionKey).toBe('0xrecv');
    expect(rows[3].leg?.amount).toBe('3');
    expect(rows[3].public.legBytesLength).toBe(40);
    expect(checkpoint.balance).toBe('120');
    expect(checkpoint.commitment).toBe(commitment(3));
  });

  it('fetches a second batch when all 32 matched', async () => {
    const chain = Array.from({ length: HISTORY_BATCH + 2 }, () => ({
      kind: 'AssetMinting',
      amount: '1',
    }));
    const { client, asked, chainLeaves } = fakeChain(chain);
    const { dart } = fakeDart();
    const { rows, end } = await walkAccountHistory({
      source: indexerUpdateSource(client),
      dart,
      chainLeaves,
      assetId: 7,
      registration: REGISTRATION,
      finalizedNumber: 1000,
    });
    expect(asked).toHaveLength(2);
    expect(rows).toHaveLength(HISTORY_BATCH + 3);
    expect(end).toBe('latest');
  });

  it('ends stopped at a wrong row, keeping the rows before it', async () => {
    const { client, chainLeaves } = fakeChain([
      { kind: 'AssetMinting', amount: '100' },
      { kind: 'AssetMinting', amount: '23', commitment: commitment(99) },
      { kind: 'AssetMinting', amount: '5' },
    ]);
    const { dart } = fakeDart();
    const { rows, end } = await walkAccountHistory({
      source: indexerUpdateSource(client),
      dart,
      chainLeaves,
      assetId: 7,
      registration: REGISTRATION,
      finalizedNumber: 1000,
    });
    expect(rows.map((r) => r.amount)).toEqual([null, '100']);
    expect(end).toEqual({
      stopped: 'NotTheChainsCommitment',
      atUpdateId: '0000001001',
    });
  });

  it("rejects a forged amount with a matching forged commitment, by the chain's leaf", async () => {
    const FORGED = commitment(4242);
    const { client, chainLeaves } = fakeChain([
      { kind: 'AssetMinting', amount: '100' },
      // The indexer changes the amount and supplies a commitment that fits it.
      { kind: 'AssetMinting', amount: '24', commitment: FORGED },
    ]);
    // A worker that would accept the forged row: only the chain's leaf can refuse it.
    const { dart, applied } = fakeDart(commitment(0), FORGED);
    const { rows, end } = await walkAccountHistory({
      source: indexerUpdateSource(client),
      dart,
      chainLeaves,
      assetId: 7,
      registration: REGISTRATION,
      finalizedNumber: 1000,
    });
    expect(rows.map((r) => r.amount)).toEqual([null, '100']);
    expect(end).toEqual({
      stopped: 'NotTheChainsCommitment',
      atUpdateId: '0000001001',
    });
    // The forged row never reached the worker.
    expect(applied.flat().map((u) => u.amount)).toEqual([100n]);
  });

  it('stops at an update whose leaf the chain does not have', async () => {
    const { client, chainLeaves, leavesAsked } = fakeChain([
      { kind: 'AssetMinting', amount: '100' },
      { kind: 'AssetMinting', amount: '5', notOnChain: true },
    ]);
    const { dart } = fakeDart();
    const { rows, end } = await walkAccountHistory({
      source: indexerUpdateSource(client),
      dart,
      chainLeaves,
      assetId: 7,
      registration: REGISTRATION,
      finalizedNumber: 1000,
    });
    expect(rows).toHaveLength(2);
    expect(end).toEqual({ stopped: 'NotOnChain', atUpdateId: '0000001001' });
    // The registration's leaf, then one multi-query for the batch.
    expect(leavesAsked).toEqual([[999n], [1000n, 1001n]]);
  });

  it("refuses a registration that is not the chain's leaf", async () => {
    const { client, chainLeaves, asked } = fakeChain([], commitment(5));
    const { dart } = fakeDart();
    await expect(
      walkAccountHistory({
        source: indexerUpdateSource(client),
        dart,
        chainLeaves,
        assetId: 7,
        registration: REGISTRATION,
        finalizedNumber: 1000,
      }),
    ).rejects.toBeInstanceOf(HistoryUnavailableError);
    expect(asked).toEqual([]);
  });

  it('settles after the last final row, and a resumed walk replays the rest', async () => {
    const { client, chainLeaves } = fakeChain([
      { kind: 'AssetMinting', amount: '100' },
      { kind: 'AssetMinting', amount: '23' },
      { kind: 'AssetMinting', amount: '5' },
    ]);
    const { dart, applied } = fakeDart();
    // Blocks 100, 101 and 102; the finalized head is 101.
    const first = await walkAccountHistory({
      source: indexerUpdateSource(client),
      dart,
      chainLeaves,
      assetId: 7,
      registration: REGISTRATION,
      finalizedNumber: 101,
    });
    expect(first.rows.map((r) => r.final)).toEqual([true, true, true, false]);
    expect(first.settled?.rows).toBe(3);
    expect(first.settled?.checkpoint.balance).toBe('123');
    expect(first.checkpoint.balance).toBe('128');
    // The final part and the rest are applied separately.
    expect(applied.map((batch) => batch.map((u) => u.amount))).toEqual([
      [100n, 23n],
      [5n],
    ]);
    // Block 102 is final now: the walk from the settled point gives that row again, final.
    const again = await walkAccountHistory({
      source: indexerUpdateSource(client),
      dart,
      chainLeaves,
      assetId: 7,
      registration: REGISTRATION,
      finalizedNumber: 102,
      resume: first.settled!.checkpoint,
    });
    expect(again.rows.map((r) => [r.amount, r.final])).toEqual([['5', true]]);
    expect(again.settled?.rows).toBe(1);
    expect(again.settled?.checkpoint.balance).toBe('128');
  });

  it('has nothing settled when even the registration is above the finalized head', async () => {
    const { client, chainLeaves } = fakeChain([
      { kind: 'AssetMinting', amount: '1' },
    ]);
    const { dart } = fakeDart();
    const { settled, rows } = await walkAccountHistory({
      source: indexerUpdateSource(client),
      dart,
      chainLeaves,
      assetId: 7,
      registration: REGISTRATION,
      finalizedNumber: 50,
    });
    expect(rows).toHaveLength(2);
    expect(settled).toBeNull();
  });

  it('ends stopped at an update of kind Unknown', async () => {
    const { client, chainLeaves } = fakeChain([
      { kind: 'AssetMinting', amount: '100' },
      { kind: 'Unknown' },
    ]);
    const { dart } = fakeDart();
    const { rows, end } = await walkAccountHistory({
      source: indexerUpdateSource(client),
      dart,
      chainLeaves,
      assetId: 7,
      registration: REGISTRATION,
      finalizedNumber: 1000,
    });
    expect(rows).toHaveLength(2);
    expect(end).toEqual({
      stopped: 'UnknownTransitionKind',
      atUpdateId: '0000001001',
    });
  });

  it('returns more after maxRounds, and resumes from the checkpoint without repeating a row', async () => {
    const chain = Array.from({ length: HISTORY_BATCH + 2 }, (_, i) => ({
      kind: 'AssetMinting',
      amount: String(i + 1),
    }));
    const { client, chainLeaves } = fakeChain(chain);
    const { dart } = fakeDart();
    const first = await walkAccountHistory({
      source: indexerUpdateSource(client),
      dart,
      chainLeaves,
      assetId: 7,
      registration: REGISTRATION,
      finalizedNumber: 1000,
      maxRounds: 1,
    });
    expect(first.end).toBe('more');
    expect(first.rows).toHaveLength(HISTORY_BATCH + 1);
    const second = await walkAccountHistory({
      source: indexerUpdateSource(client),
      dart,
      chainLeaves,
      assetId: 7,
      registration: REGISTRATION,
      finalizedNumber: 1000,
      resume: first.checkpoint,
    });
    expect(second.end).toBe('latest');
    expect(second.rows.map((r) => r.amount)).toEqual(['33', '34']);
    expect(dart.historyStart).toHaveBeenCalledTimes(1);
  });

  it('gives plain strings, never a bigint', async () => {
    const { client, chainLeaves } = fakeChain([
      { kind: 'AssetMinting', amount: '7' },
    ]);
    const { dart } = fakeDart();
    const { rows, checkpoint } = await walkAccountHistory({
      source: indexerUpdateSource(client),
      dart,
      chainLeaves,
      assetId: 7,
      registration: REGISTRATION,
      finalizedNumber: 1000,
    });
    expect(() => JSON.stringify(rows)).not.toThrow();
    expect(typeof checkpoint.balance).toBe('string');
  });
});

describe('update sources', () => {
  it('asks the indexer for whole prefix buckets, never a nullifier', async () => {
    const variables: Record<string, unknown>[] = [];
    const client: IndexerClient = {
      query: async <T>(
        _document: string,
        vars: Record<string, unknown> = {},
      ): Promise<T> => {
        variables.push(vars);
        return {
          confidentialAccountStateUpdates: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [],
          },
        } as T;
      },
    };
    const nullifiers = Array.from({ length: 40 }, (_, i) => nullifier(i));
    await indexerUpdateSource(client).lookup(nullifiers, {
      afterLeafIndex: 0n,
    });
    expect(variables).toHaveLength(1);
    const sent = JSON.stringify(variables);
    for (const n of nullifiers) expect(sent).not.toContain(n.slice(2, 12));
    for (const p of variables[0].prefixes as unknown[]) {
      expect(Number.isInteger(p)).toBe(true);
      expect(p as number).toBeGreaterThanOrEqual(0);
      expect(p as number).toBeLessThan(65_536);
    }
  });

  it('walks with any source and records the leaf index in the checkpoint', async () => {
    const asked: { count: number; afterLeafIndex: bigint }[] = [];
    const update = (i: number): IndexedUpdate => ({
      id: String(1000 + i).padStart(10, '0'),
      kind: 'AssetMinting',
      nullifier: nullifier(i),
      amount: '5',
      leafIndex: String(1000 + i),
      commitment: commitment(i + 1),
      leg: null,
      block: 50,
      atMs: null,
      extrinsicHash: null,
      call: null,
    });
    const source: UpdateSource = {
      name: 'chain',
      lookup: async (nullifiers, { afterLeafIndex }) => {
        asked.push({ count: nullifiers.length, afterLeafIndex });
        const out = new Map<string, IndexedUpdate>();
        for (const i of [0, 1]) {
          if (nullifiers.includes(nullifier(i)))
            out.set(nullifier(i), update(i));
        }
        return out;
      },
    };
    const { chainLeaves } = fakeChain([
      { kind: 'AssetMinting', amount: '5' },
      { kind: 'AssetMinting', amount: '5' },
    ]);
    const { dart } = fakeDart();
    const { rows, checkpoint, settled } = await walkAccountHistory({
      source,
      dart,
      chainLeaves,
      assetId: 7,
      registration: REGISTRATION,
      finalizedNumber: 1000,
    });
    expect(asked[0]).toEqual({ count: HISTORY_BATCH, afterLeafIndex: 999n });
    expect(rows.map((r) => r.atMs)).toEqual([0, null, null]);
    expect(checkpoint.leafIndex).toBe('1001');
    expect(checkpoint.balance).toBe('10');
    expect(settled?.checkpoint.leafIndex).toBe('1001');
    // A resumed walk asks only above the checkpoint's leaf.
    await walkAccountHistory({
      source,
      dart,
      chainLeaves,
      assetId: 7,
      resume: checkpoint,
      finalizedNumber: 1000,
    });
    expect(asked.at(-1)?.afterLeafIndex).toBe(1001n);
  });
});

describe('updates without leg bytes (the chain source)', () => {
  const legUpdate = (i: number, kind: string): IndexedUpdate => ({
    id: String(1000 + i).padStart(10, '0'),
    kind,
    nullifier: nullifier(i),
    amount: null,
    leafIndex: String(1000 + i),
    commitment: commitment(i + 1),
    leg: {
      settlementId: '0x' + 'ab'.repeat(32),
      legId: 0,
      encryptedData: '',
      settlementStatus: 'Unknown',
      memo: null,
    },
    block: 50,
    atMs: null,
    extrinsicHash: null,
    call: null,
  });
  const sourceOf = (updates: IndexedUpdate[]): UpdateSource => ({
    name: 'chain',
    lookup: async (nullifiers) =>
      new Map(
        updates
          .filter((u) => nullifiers.includes(u.nullifier))
          .map((u) => [u.nullifier, u]),
      ),
  });

  it('replays a kind that moves no amount without its leg', async () => {
    const { chainLeaves } = fakeChain([
      { kind: 'ReceiverAffirmation' },
      { kind: 'SenderAffirmation' },
    ]);
    const { dart, applied } = fakeDart();
    const { end } = await walkAccountHistory({
      source: sourceOf([
        legUpdate(0, 'ReceiverAffirmation'),
        legUpdate(1, 'SenderAffirmation'),
      ]),
      dart,
      chainLeaves,
      assetId: 7,
      registration: REGISTRATION,
      finalizedNumber: 1000,
    });
    expect(applied.flat().map((u) => [u.kind, u.legBytes])).toEqual([
      ['ReceiverAffirmation', undefined],
    ]);
    // A kind with an amount can't be replayed without its leg.
    expect(end).toEqual({ stopped: 'DecodeFailed', atUpdateId: '0000001001' });
  });
});

describe('chainLeavesReader', () => {
  it('reads leaves at the block hash it is given', async () => {
    const atCalls: string[] = [];
    const multi = vi.fn(async (indices: bigint[]) =>
      indices.map(() => ({
        isSome: true,
        unwrap: () => ({ toHex: () => '0xAB' }),
      })),
    );
    const latest = vi.fn();
    const api = {
      at: async (hash: string) => {
        atCalls.push(hash);
        return { query: { confidentialAssets: { accountLeaves: { multi } } } };
      },
      query: { confidentialAssets: { accountLeaves: { multi: latest } } },
    } as unknown as ApiPromise;
    const read = chainLeavesReader(api, '0xfeed');
    expect(await read([1n, 2n])).toEqual(['0xab', '0xab']);
    expect(atCalls).toEqual(['0xfeed']);
    expect(multi).toHaveBeenCalledWith([1n, 2n]);
    expect(latest).not.toHaveBeenCalled();
  });
});

describe('prefixOf and activityDirection', () => {
  it("equals the library's nullifierPrefix", () => {
    const nullifiers = [
      ...updatesFixture.data.confidentialAccountStateUpdates.nodes.map(
        (n) => n.nullifier,
      ),
      '0x' + '00'.repeat(32),
      '0xffff' + '00'.repeat(30),
    ];
    expect(nullifiers.length).toBeGreaterThanOrEqual(5);
    for (const n of nullifiers) expect(prefixOf(n)).toBe(nullifierPrefix(n));
  });

  it.each([
    ['AssetMinting', 'in'],
    ['ReceiverClaim', 'in'],
    ['InstantReceiverAffirmation', 'in'],
    ['SenderRevertAffirmation', 'in'],
    ['SenderAffirmation', 'out'],
    ['InstantSenderAffirmation', 'out'],
    ['ReceiverAffirmation', 'none'],
    ['SenderUpdateCounter', 'none'],
    ['ReceiverRevertAffirmation', 'none'],
    ['AccountAssetRegistration', 'none'],
  ])('%s is %s', (kind, direction) => {
    expect(activityDirection(kind)).toBe(direction);
  });
});
