import type { ApiPromise } from '@polkadot/api';
import { describe, expect, it, vi } from 'vitest';
import { CHAIN_LEG_PAGE_SIZE, scanChainOpenLegs } from '../chainLegScan';
import type { LegScanResult } from '../dartApi';
import { SCAN_CHUNK } from '../legChunks';

// The chain scan must work, and load, with no indexer at all.
vi.mock('@/services/indexer/indexerClient', () => {
  throw new Error('the indexer must not be loaded by the chain leg scan');
});

const AT = '0x' + 'f0'.repeat(32);
const ref = (n: number) => '0x' + n.toString(16).padStart(64, '0');

/**
 * A node holding `count` open legs (leg `n`'s bytes are `[n % 256, n >> 8]`), served in pages.
 * `broken` legs fail to unwrap. Records each page request.
 */
function legNode(count: number, broken: Set<number> = new Set()) {
  const pages: { startKey?: string; at: string }[] = [];
  const keyOf = (n: number) => '0xkey' + String(n).padStart(8, '0');
  const api = {
    at: async (at: string) => ({
      query: {
        confidentialAssets: {
          settlementLegs: {
            entriesPaged: async ({
              pageSize,
              startKey,
            }: {
              pageSize: number;
              startKey?: string;
            }) => {
              pages.push({ startKey, at });
              const from = startKey ? Number(startKey.slice(5)) + 1 : 0;
              return Array.from(
                { length: Math.max(0, Math.min(pageSize, count - from)) },
                (_, i) => {
                  const n = from + i;
                  return [
                    {
                      args: [
                        { toHex: () => ref(n) },
                        { toNumber: () => n % 3 },
                      ],
                      toHex: () => keyOf(n),
                    },
                    {
                      isSome: true,
                      unwrap: () => ({
                        toU8a: () => {
                          if (broken.has(n)) throw new Error('bad leg');
                          return new Uint8Array([n % 256, n >> 8]);
                        },
                      }),
                    },
                  ];
                },
              );
            },
          },
        },
      },
    }),
  } as unknown as ApiPromise;
  return { api, pages };
}

/** A worker whose answer for leg `n` is `answer(n)`. */
function fakeDart(answer: (n: number) => LegScanResult) {
  const chunks: number[] = [];
  const dart = {
    scanLegs: vi.fn(async ({ legs }: { legs: Uint8Array[] }) => {
      chunks.push(legs.length);
      return { results: legs.map((b) => answer(b[0] + (b[1] << 8))) };
    }),
  };
  return { dart, chunks };
}

describe('scanChainOpenLegs', () => {
  it('sends storage legs to the worker in chunks', async () => {
    const { api, pages } = legNode(CHAIN_LEG_PAGE_SIZE + 20);
    const { dart, chunks } = fakeDart(() => ({ ok: true }));
    const progress: number[] = [];
    const result = await scanChainOpenLegs({
      polkadotApi: api,
      dart,
      at: AT,
      onProgress: (p) => progress.push(p.scanned),
    });
    expect(result).toEqual({
      found: [],
      scanned: CHAIN_LEG_PAGE_SIZE + 20,
      undecodable: 0,
      complete: true,
    });
    expect(chunks.every((c) => c <= SCAN_CHUNK)).toBe(true);
    expect(chunks.reduce((a, b) => a + b, 0)).toBe(CHAIN_LEG_PAGE_SIZE + 20);
    expect(pages).toHaveLength(2);
    expect(pages.every((p) => p.at === AT)).toBe(true);
    expect(progress.at(-1)).toBe(CHAIN_LEG_PAGE_SIZE + 20);
  });

  it('maps roles as the indexer scan does', async () => {
    const { api } = legNode(10);
    const { dart } = fakeDart((n): LegScanResult => {
      if (n === 1) return { ok: true, role: 'Sender' };
      if (n === 4) return { ok: true, role: 'Receiver', mediatorIndex: 2 };
      if (n === 7) return { ok: true, mediatorIndex: 0 };
      return { ok: true };
    });
    const result = await scanChainOpenLegs({ polkadotApi: api, dart, at: AT });
    expect(result.found).toEqual([
      { settlementId: ref(1), legId: 1, roles: ['sender'] },
      {
        settlementId: ref(4),
        legId: 1,
        roles: ['receiver', 'mediator'],
        mediatorIndex: 2,
      },
      { settlementId: ref(7), legId: 1, roles: ['mediator'], mediatorIndex: 0 },
    ]);
  });

  it('stops at CHAIN_LEG_SCAN_MAX and says so', async () => {
    const { api } = legNode(130);
    const { dart } = fakeDart(() => ({ ok: true }));
    const result = await scanChainOpenLegs({
      polkadotApi: api,
      dart,
      at: AT,
      max: 100,
    });
    expect(result.scanned).toBe(100);
    expect(result.complete).toBe(false);
  });

  it('one unreadable leg does not stop it', async () => {
    const { api } = legNode(10, new Set([2]));
    const { dart } = fakeDart((n) =>
      n === 5
        ? { ok: false, code: 'DecodeFailed' }
        : n === 8
          ? { ok: true, role: 'Receiver' }
          : { ok: true },
    );
    const result = await scanChainOpenLegs({ polkadotApi: api, dart, at: AT });
    expect(result.scanned).toBe(10);
    expect(result.undecodable).toBe(2);
    expect(result.found.map((f) => f.settlementId)).toEqual([ref(8)]);
  });
});
