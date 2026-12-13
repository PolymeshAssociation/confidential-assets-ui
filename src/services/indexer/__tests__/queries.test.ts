import { describe, expect, it } from 'vitest';
import type { IndexerClient } from '../indexerClient';
import { isIndexerError } from '../indexerClient';
import {
  blockOfEventId,
  fetchAssets,
  fetchOpenLegs,
  fetchSettlementCounts,
  fetchSettlementLegs,
  fetchSettlements,
  fetchUpdatesByPrefixes,
  FINISHED_SETTLEMENT_STATUSES,
  parseAmountString,
  parseIndexerDatetime,
  parseLegRow,
} from '../queries';
import assetsPage from './fixtures/assets-page.json';
import openLegs from './fixtures/open-legs-page.json';
import settlementLegs from './fixtures/settlement-legs-finalized.json';
import settlementsPage from './fixtures/settlements-page.json';
import updatesByPrefix from './fixtures/updates-by-prefix.json';

/** A client that answers each call with the next of `answers`, recording the variables. */
function scripted(...answers: unknown[]) {
  const calls: { document: string; variables: Record<string, unknown> }[] = [];
  const client: IndexerClient = {
    query: async <T>(
      document: string,
      variables: Record<string, unknown> = {},
    ): Promise<T> => {
      calls.push({ document, variables });
      const next = answers.shift();
      if (next === undefined) throw new Error('no more answers');
      return structuredClone(next) as T;
    },
  };
  return { client, calls };
}

function malformedCode(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    return isIndexerError(e) ? e.code : 'other';
  }
  return undefined;
}

describe('pure helpers', () => {
  it('reads a block time without a zone as UTC', () => {
    expect(parseIndexerDatetime('2026-12-11T20:53:18')).toBe(
      Date.UTC(2026, 11, 11, 20, 53, 18),
    );
    expect(parseIndexerDatetime('2026-12-11T20:53:18.001')).toBe(
      Date.UTC(2026, 11, 11, 20, 53, 18, 1),
    );
    expect(parseIndexerDatetime('2026-12-11T20:53:18Z')).toBe(
      Date.UTC(2026, 11, 11, 20, 53, 18),
    );
    expect(malformedCode(() => parseIndexerDatetime('yesterday'))).toBe(
      'Malformed',
    );
  });

  it('reads the block of an event ID', () => {
    expect(blockOfEventId('0000007427/0000000002')).toBe(7427);
    expect(malformedCode(() => blockOfEventId('7427'))).toBe('Malformed');
  });

  it('accepts amounts of digits only', () => {
    expect(parseAmountString('7')).toBe('7');
    expect(parseAmountString('1000012')).toBe('1000012');
    const big = '123456789012345678901234567890';
    expect(parseAmountString(big)).toBe(big);
    for (const bad of ['1e21', '1.5', '-1', '', null, 7]) {
      expect(malformedCode(() => parseAmountString(bad))).toBe('Malformed');
    }
  });

  it('refuses a leg without its encrypted data', () => {
    const raw = structuredClone(
      openLegs.pages[0].data.confidentialLegs.nodes[0],
    );
    delete (raw as { encryptedData?: string }).encryptedData;
    expect(malformedCode(() => parseLegRow(raw))).toBe('Malformed');
  });
});

describe('fetchAssets', () => {
  const empty = { confidentialAssets: { totalCount: 0, nodes: [] } };

  it('sends no filter for an empty search', async () => {
    const { client, calls } = scripted(empty);
    await fetchAssets(client, { search: '  ' });
    expect(calls[0].variables).toEqual({ first: 25, offset: 0 });
  });

  it('adds an exact asset ID to the text search for digits', async () => {
    const { client, calls } = scripted(assetsPage.data);
    const { rows, totalCount } = await fetchAssets(client, {
      search: '160',
      offset: 25,
    });
    expect(calls[0].variables).toEqual({
      first: 25,
      offset: 25,
      filter: {
        or: [
          { assetId: { equalTo: 160 } },
          { name: { includesInsensitive: '160' } },
          { symbol: { includesInsensitive: '160' } },
        ],
      },
    });
    expect(totalCount).toBe(1);
    expect(rows[0]).toMatchObject({
      assetId: 160,
      decimals: 2,
      totalSupply: '1000012',
    });
    expect(typeof rows[0].createdAtMs).toBe('number');
  });

  it('searches text only for a number above 2^32 - 1', async () => {
    const { client, calls } = scripted(empty);
    await fetchAssets(client, { search: '99999999999' });
    expect(calls[0].variables.filter).toEqual({
      or: [
        { name: { includesInsensitive: '99999999999' } },
        { symbol: { includesInsensitive: '99999999999' } },
      ],
    });
  });
});

describe('fetchOpenLegs', () => {
  it('follows the cursor to the last page and forwards afterEventId', async () => {
    const [p1, p2] = openLegs.pages;
    const { client, calls } = scripted(p1.data, p2.data);
    const pages: number[] = [];
    const legs = await fetchOpenLegs(client, {
      afterEventId: '0000000001/0000000000',
      onPage: (page) => {
        pages.push(page.length);
      },
    });
    expect(calls).toHaveLength(2);
    expect(calls[0].variables).toMatchObject({
      after: null,
      afterEventId: '0000000001/0000000000',
      statuses: ['Pending', 'Executed', 'Rejected'],
    });
    expect(calls[1].variables.after).toBe(
      p1.data.confidentialLegs.pageInfo.endCursor,
    );
    expect(pages).toEqual([2, 1]);
    expect(legs).toHaveLength(3);
    expect(legs[0].encryptedData).toMatch(/^0x[0-9a-f]+$/);
    expect(legs[0].createdBlock).toBe(blockOfEventId(legs[0].createdEventId));
  });

  it('asks for the statuses given: finished legs with the same request for every user', async () => {
    const [p1, p2] = openLegs.pages;
    const { client, calls } = scripted(p1.data, p2.data);
    await fetchOpenLegs(client, { statuses: FINISHED_SETTLEMENT_STATUSES });
    expect(calls[0].variables).toEqual({
      after: null,
      afterEventId: '',
      statuses: ['Finalized'],
    });
  });
});

describe('fetchSettlementLegs', () => {
  it('keeps the legs of a finalized settlement', async () => {
    const { client, calls } = scripted(settlementLegs.data);
    const s = await fetchSettlementLegs(client, '0xfdc7');
    expect(calls[0].variables).toEqual({ id: '0xfdc7' });
    expect(s?.status).toBe('Finalized');
    expect(s?.legs[0].legId).toBe(0);
    expect(s?.legs[0].settlement.status).toBe('Finalized');
    expect(s?.legs[0].affirmations).toContainEqual({
      party: 'Mediator',
      keyIndex: 0,
      status: 'Affirmed',
    });
  });

  it('returns null for an unknown settlement', async () => {
    const { client } = scripted({ confidentialSettlement: null });
    expect(await fetchSettlementLegs(client, '0x00')).toBeNull();
  });
});

describe('fetchUpdatesByPrefixes', () => {
  it('returns the rows of every page, keyed by nullifier', async () => {
    const nodes = updatesByPrefix.data.confidentialAccountStateUpdates.nodes;
    const page1 = {
      confidentialAccountStateUpdates: {
        pageInfo: { hasNextPage: true, endCursor: 'c1' },
        nodes: nodes.slice(0, 2),
      },
    };
    const page2 = {
      confidentialAccountStateUpdates: {
        pageInfo: { hasNextPage: false, endCursor: 'c2' },
        nodes: nodes.slice(2),
      },
    };
    const { client, calls } = scripted(page1, page2);
    const map = await fetchUpdatesByPrefixes(client, [27921, 37496, 15822]);
    expect(calls.map((c) => c.variables)).toEqual([
      { prefixes: [27921, 37496, 15822], after: null },
      { prefixes: [27921, 37496, 15822], after: 'c1' },
    ]);
    expect(map.size).toBe(nodes.length);
    for (const node of nodes) {
      const row = map.get(node.nullifier);
      expect(row?.kind).toBe(node.kind);
      expect(row?.commitment).toBe(node.leaf.value);
    }
    const mint = [...map.values()].find((r) => r.kind === 'AssetMinting');
    expect(mint?.amount).toMatch(/^\d+$/);
    expect(mint?.leg).toBeNull();
    const leg = [...map.values()].find((r) => r.kind === 'SenderAffirmation');
    expect(leg?.amount).toBeNull();
    expect(leg?.leg?.encryptedData).toMatch(/^0x/);
    expect(leg?.call).toBe('sender_affirmation');
  });

  it('asks nothing for no prefix', async () => {
    const { client, calls } = scripted();
    expect((await fetchUpdatesByPrefixes(client, [])).size).toBe(0);
    expect(calls).toHaveLength(0);
  });
});

describe('fetchSettlements', () => {
  it('reads a page of settlements, newest first, with their encrypted legs', async () => {
    const { client, calls } = scripted(settlementsPage.data);
    const { rows, totalCount } = await fetchSettlements(client, {
      first: 2,
      offset: 50,
    });
    expect(calls[0].variables).toEqual({ first: 2, offset: 50 });
    expect(totalCount).toBe(405);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      settlementId:
        '0x3b108b81575163da0d4538c5da696ce26c76c158ea6174f569229f81d88b5412',
      status: 'Finalized',
      memo: 'B9: settle instantly',
      legCount: 1,
      createdBlock: 10528,
      createdAtMs: Date.UTC(2026, 11, 12, 1, 31, 12),
    });
    expect(rows[0].legs[0].legId).toBe(0);
    expect(rows[0].legs[0].encryptedData).toMatch(/^0x[0-9a-f]+$/);
    expect(rows[0].createdBlock).toBeGreaterThan(rows[1].createdBlock);
  });

  it('filters by status and caps a page at the indexer maximum', async () => {
    const { client, calls } = scripted({
      confidentialSettlements: { totalCount: 0, nodes: [] },
    });
    await fetchSettlements(client, { status: 'Pending', first: 500 });
    expect(calls[0].variables).toEqual({
      first: 100,
      offset: 0,
      filter: { status: { equalTo: 'Pending' } },
    });
  });

  it('throws Malformed for a row missing a field or with an unknown status', async () => {
    const row = settlementsPage.data.confidentialSettlements.nodes[0];
    for (const bad of [
      { ...row, status: 'Gone' },
      { ...row, legCount: null },
      { ...row, createdEvent: null },
      { ...row, legs: null },
      { ...row, legs: { nodes: [{ legId: 0, encryptedData: null }] } },
    ]) {
      const { client } = scripted({
        confidentialSettlements: { totalCount: 1, nodes: [bad] },
      });
      await expect(fetchSettlements(client)).rejects.toMatchObject({
        code: 'Malformed',
      });
    }
  });
});

describe('fetchSettlementCounts', () => {
  it('reads every status in one request', async () => {
    const { client, calls } = scripted({
      pending: { totalCount: 141 },
      executed: { totalCount: 3 },
      rejected: { totalCount: 5 },
      finalized: { totalCount: 256 },
    });
    expect(await fetchSettlementCounts(client)).toEqual({
      Pending: 141,
      Executed: 3,
      Rejected: 5,
      Finalized: 256,
    });
    expect(calls).toHaveLength(1);
  });

  it('throws Malformed when a count is missing', async () => {
    const { client } = scripted({ pending: { totalCount: 1 } });
    await expect(fetchSettlementCounts(client)).rejects.toMatchObject({
      code: 'Malformed',
    });
  });
});
