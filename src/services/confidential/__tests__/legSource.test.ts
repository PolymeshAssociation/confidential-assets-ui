import type { IndexerClient } from '@/services/indexer';
import openLegs from '@/services/indexer/__tests__/fixtures/open-legs-page.json';
import type { ApiPromise } from '@polkadot/api';
import { compactAddLength, hexToU8a } from '@polkadot/util';
import { describe, expect, it } from 'vitest';
import { chainLegPages } from '../chainLegScan';
import type { LegPage } from '../legSource';
import { indexerLegPages } from '../legSource';

type RawRow =
  (typeof openLegs.pages)[0]['data']['confidentialLegs']['nodes'][0];

/** An indexer answering with `pages` (lists of raw rows), recording the variables. */
function indexer(pages: RawRow[][]) {
  const calls: Record<string, unknown>[] = [];
  const client: IndexerClient = {
    query: async <T>(_doc: string, variables: Record<string, unknown> = {}) => {
      calls.push(variables);
      const i = calls.length - 1;
      return {
        confidentialLegs: {
          totalCount: pages.flat().length,
          pageInfo: {
            hasNextPage: i < pages.length - 1,
            endCursor: `c${i}`,
          },
          nodes: pages[i],
        },
      } as T;
    },
  } as IndexerClient;
  return { client, calls };
}

const rows = [
  ...openLegs.pages[0].data.confidentialLegs.nodes,
  ...openLegs.pages[1].data.confidentialLegs.nodes,
] as RawRow[];

/** A node holding `legs` in `settlementLegs`, served in pages of the size asked for. */
function chainNode(
  legs: { ref: string; legId: number; bytes: Uint8Array | null }[],
) {
  const api = {
    at: async () => ({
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
              const from = startKey ? Number(startKey) + 1 : 0;
              return legs.slice(from, from + pageSize).map((l, i) => [
                {
                  args: [{ toHex: () => l.ref }, { toNumber: () => l.legId }],
                  toHex: () => String(from + i),
                },
                {
                  isSome: true,
                  unwrap: () => ({
                    toU8a: () => {
                      if (!l.bytes) throw new Error('bad leg');
                      return l.bytes;
                    },
                  }),
                },
              ]);
            },
          },
        },
      },
    }),
  } as unknown as ApiPromise;
  return api;
}

async function collect(pages: ReturnType<typeof indexerLegPages>) {
  const seen: LegPage[] = [];
  const end = await pages(async (p) => {
    seen.push(p);
  });
  return { seen, end };
}

describe('legSource', () => {
  it("gives the indexer's hex as length-prefixed bytes, with its details", async () => {
    const { client, calls } = indexer([rows.slice(0, 2), rows.slice(2)]);
    const finalizedNumber = Number(rows[1].createdEvent.block.blockId);
    const { seen, end } = await collect(
      indexerLegPages(client, {
        statuses: ['Pending'],
        finalizedNumber,
      }),
    );
    expect(end.complete).toBe(true);
    expect(calls[0]).toMatchObject({ statuses: ['Pending'], afterEventId: '' });
    const legs = seen.flatMap((p) => p.legs);
    expect(legs).toHaveLength(3);
    expect(legs[0].bytes).toEqual(
      compactAddLength(hexToU8a(rows[0].encryptedData)),
    );
    expect(legs[0]).toMatchObject({
      settlementId: rows[0].settlementId,
      legId: rows[0].legId,
      createdEventId: rows[0].createdEventId,
      final: true,
    });
    expect(legs[0].settlement).toBeDefined();
    // The cursor of a page stops at the finalized block.
    expect(seen[0].cursor).toBe(rows[1].createdEventId);
    expect(legs[2].final).toBe(legs[2].createdBlock! <= finalizedNumber);
  });

  it('counts a bad hex as unreadable, and still moves the cursor past it', async () => {
    const bad = { ...rows[0], encryptedData: 'nope' };
    const { client } = indexer([[bad, rows[1]]]);
    const { seen } = await collect(
      indexerLegPages(client, { statuses: ['Pending'], finalizedNumber: 1e9 }),
    );
    expect(seen[0].unreadable).toBe(1);
    expect(seen[0].legs).toHaveLength(1);
    expect(seen[0].cursor).toBe(rows[1].createdEventId);
  });

  it('stops the indexer paging at max, saying where to continue', async () => {
    const { client, calls } = indexer([rows.slice(0, 2), rows.slice(2)]);
    const { seen, end } = await collect(
      indexerLegPages(client, {
        statuses: ['Finalized'],
        finalizedNumber: 1e9,
        max: 2,
      }),
    );
    expect(calls).toHaveLength(1);
    expect(seen).toHaveLength(1);
    expect(end).toEqual({
      complete: false,
      lastEventId: rows[1].createdEventId,
    });
  });

  it('stops the chain source at max with complete false', async () => {
    const legs = Array.from({ length: 7 }, (_, n) => ({
      ref: '0x' + String(n).padStart(64, '0'),
      legId: 0,
      bytes: new Uint8Array([n]),
    }));
    const { seen, end } = await collect(
      chainLegPages(chainNode(legs), { at: '0x01', max: 5 }),
    );
    expect(end.complete).toBe(false);
    expect(seen.flatMap((p) => p.legs)).toHaveLength(5);
    const all = await collect(chainLegPages(chainNode(legs), { at: '0x01' }));
    expect(all.end.complete).toBe(true);
    expect(all.seen.flatMap((p) => p.legs)).toHaveLength(7);
  });

  it('counts an unreadable chain value', async () => {
    const { seen } = await collect(
      chainLegPages(
        chainNode([
          { ref: '0x' + '1'.repeat(64), legId: 0, bytes: null },
          { ref: '0x' + '2'.repeat(64), legId: 1, bytes: new Uint8Array([4]) },
        ]),
        { at: '0x01' },
      ),
    );
    expect(seen[0]).toMatchObject({ unreadable: 1 });
    expect(seen[0].legs.map((l) => l.legId)).toEqual([1]);
  });

  it('gives the same leg from both sources', async () => {
    const row = rows[0];
    const bytes = compactAddLength(hexToU8a(row.encryptedData));
    const fromIndexer = (
      await collect(
        indexerLegPages(indexer([[row]]).client, {
          statuses: ['Pending'],
          finalizedNumber: 1e9,
        }),
      )
    ).seen[0].legs[0];
    const fromChain = (
      await collect(
        chainLegPages(
          chainNode([{ ref: row.settlementId, legId: row.legId, bytes }]),
          { at: '0x01' },
        ),
      )
    ).seen[0].legs[0];
    const pick = (l: typeof fromChain) => ({
      settlementId: l.settlementId,
      legId: l.legId,
      bytes: l.bytes,
      final: l.final,
    });
    expect(pick(fromChain)).toEqual(pick(fromIndexer));
  });
});
