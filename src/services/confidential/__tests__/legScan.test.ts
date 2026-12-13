import type { IndexerClient } from '@/services/indexer';
import { describe, expect, it, vi } from 'vitest';
import type { LegScanResult } from '../dartApi';
import { SCAN_CHUNK } from '../legChunks';
import { scanOpenLegs } from '../legScan';

const HEX = '0x' + '11'.repeat(100);

/** A raw indexer leg in block `block`, numbered `n` (its settlement ref ends in `n`). */
function rawLeg(n: number, block: number, encryptedData = HEX) {
  return {
    settlementId: '0x' + n.toString(16).padStart(64, '0'),
    legId: 0,
    encryptedData,
    createdEventId: `${String(block).padStart(10, '0')}/${String(n).padStart(10, '0')}`,
    createdEvent: {
      block: { blockId: block, datetime: '2026-12-11T20:00:00' },
    },
    affirmations: { nodes: [] },
    settlement: { status: 'Pending', memo: `m${n}`, legCount: 1 },
  };
}

/** A client that serves `legs` in pages of `pageSize`, recording the variables of each call. */
function legClient(legs: ReturnType<typeof rawLeg>[], pageSize = 100) {
  const calls: Record<string, unknown>[] = [];
  const client: IndexerClient = {
    query: async <T>(
      _document: string,
      variables: Record<string, unknown> = {},
    ): Promise<T> => {
      calls.push(variables);
      const start = variables.after ? Number(variables.after) : 0;
      const nodes = legs.slice(start, start + pageSize);
      const end = start + nodes.length;
      return {
        confidentialLegs: {
          totalCount: legs.length,
          pageInfo: { hasNextPage: end < legs.length, endCursor: String(end) },
          nodes,
        },
      } as T;
    },
  };
  return { client, calls };
}

describe('scanOpenLegs', () => {
  it('sends legs in chunks of 50 and joins each result to its leg', async () => {
    const legs = Array.from({ length: 120 }, (_, i) => rawLeg(i + 1, 10 + i));
    const { client } = legClient(legs);
    const chunks: number[] = [];
    const dart = {
      scanLegs: vi.fn(async ({ legs: bytes }: { legs: Uint8Array[] }) => {
        chunks.push(bytes.length);
        const base = chunks.slice(0, -1).reduce((a, b) => a + b, 0);
        return {
          results: bytes.map((_, i): LegScanResult => {
            const n = base + i + 1;
            if (n === 3) return { ok: true, role: 'Sender' };
            if (n === 60)
              return { ok: true, role: 'Receiver', mediatorIndex: 1 };
            if (n === 110) return { ok: true, mediatorIndex: 0 };
            return { ok: true };
          }),
        };
      }),
    };
    const progress: number[] = [];
    const result = await scanOpenLegs({
      client,
      dart,
      finalizedNumber: 1000,
      onProgress: (p) => progress.push(p.scanned),
    });
    expect(chunks).toEqual([SCAN_CHUNK, SCAN_CHUNK, 20]);
    expect(progress).toEqual([50, 100, 120]);
    expect(result.scanned).toBe(120);
    expect(result.undecodable).toBe(0);
    expect(result.found.map((f) => [f.memo, f.roles, f.mediatorIndex])).toEqual(
      [
        ['m3', ['sender'], undefined],
        ['m60', ['receiver', 'mediator'], 1],
        ['m110', ['mediator'], 0],
      ],
    );
    expect(result.cursor).toBe(legs[119].createdEventId);
  });

  it('counts a non-hex leg and an unreadable one as undecodable', async () => {
    const legs = [rawLeg(1, 10, 'zz'), rawLeg(2, 11), rawLeg(3, 12)];
    const { client } = legClient(legs);
    const dart = {
      scanLegs: vi.fn(async (args: { legs: Uint8Array[] }) => ({
        sent: args.legs.length,
        results: [
          { ok: false, code: 'DecodeFailed' },
          { ok: true, role: 'Receiver' },
        ] as LegScanResult[],
      })),
    };
    const result = await scanOpenLegs({ client, dart, finalizedNumber: 100 });
    expect(dart.scanLegs.mock.calls[0][0].legs).toHaveLength(2);
    expect(result.undecodable).toBe(2);
    expect(result.found.map((f) => f.memo)).toEqual(['m3']);
  });

  it('returns a leg above the finalized block as not final, without moving the cursor past it', async () => {
    const legs = [rawLeg(1, 10), rawLeg(2, 20), rawLeg(3, 30)];
    const { client } = legClient(legs);
    const dart = {
      scanLegs: vi.fn(async ({ legs: bytes }: { legs: Uint8Array[] }) => ({
        results: bytes.map((): LegScanResult => ({ ok: true, role: 'Sender' })),
      })),
    };
    const result = await scanOpenLegs({ client, dart, finalizedNumber: 20 });
    expect(result.found.map((f) => f.final)).toEqual([true, true, false]);
    expect(result.cursor).toBe(legs[1].createdEventId);
  });

  it('forwards the resume point, and keeps it when nothing is new', async () => {
    const { client, calls } = legClient([]);
    const dart = { scanLegs: vi.fn() };
    const result = await scanOpenLegs({
      client,
      dart,
      afterEventId: '0000000010/0000000001',
      finalizedNumber: 20,
    });
    expect(calls[0].afterEventId).toBe('0000000010/0000000001');
    expect(dart.scanLegs).not.toHaveBeenCalled();
    expect(result).toEqual({
      found: [],
      scanned: 0,
      undecodable: 0,
      cursor: '0000000010/0000000001',
    });
  });

  it('stops between chunks when aborted, and returns nothing', async () => {
    const legs = Array.from({ length: 120 }, (_, i) => rawLeg(i + 1, 10));
    const { client } = legClient(legs);
    const controller = new AbortController();
    const dart = {
      scanLegs: vi.fn(async ({ legs: bytes }: { legs: Uint8Array[] }) => {
        controller.abort();
        return { results: bytes.map((): LegScanResult => ({ ok: true })) };
      }),
    };
    await expect(
      scanOpenLegs({
        client,
        dart,
        finalizedNumber: 100,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(dart.scanLegs).toHaveBeenCalledTimes(1);
  });
});
