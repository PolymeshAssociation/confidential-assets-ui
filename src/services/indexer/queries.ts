/**
 * The indexer queries the app makes, as exported documents (copy them) and one function each.
 *
 * Every function returns plain, typed rows: numbers for heights and IDs that fit, decimal
 * strings for amounts and leaf indices, never a `bigint`. A row missing a field the app needs
 * throws `IndexerError` `Malformed`, so that a schema change fails here, in one place.
 *
 * The indexer is a convenience: nothing here is the source of truth for an account's state.
 * Leg bytes are the bare payload (no SCALE length prefix): convert them with
 * `legBytesFromIndexerHex` (`src/services/confidential/indexerLegBytes.ts`).
 */

import { isAssetId } from '@/utils/assetId';
import type { IndexerClient } from './indexerClient';
import { IndexerError } from './indexerClient';

/** The indexer returns at most this many rows per page, whatever `first` asks for. */
export const PAGE_SIZE = 100;

// ---------------------------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------------------------

function malformed(what: string): IndexerError {
  return new IndexerError('Malformed', `Unexpected indexer data: ${what}.`);
}

/**
 * A block's `datetime` as ms since the epoch. The indexer prints it in UTC without a zone
 * suffix (`2026-12-11T20:53:18`): `Z` is added when no zone is given.
 */
export function parseIndexerDatetime(s: string): number {
  if (typeof s !== 'string' || !s) throw malformed('a block time is missing');
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
  const ms = Date.parse(hasZone ? s : `${s}Z`);
  if (Number.isNaN(ms)) throw malformed(`block time "${s}"`);
  return ms;
}

/** The block of an event ID (`"0000007427/0000000002"` is in block 7427). */
export function blockOfEventId(id: string): number {
  const m = typeof id === 'string' ? /^(\d+)\/\d+$/.exec(id) : null;
  if (!m) throw malformed(`event ID "${String(id)}"`);
  return Number(m[1]);
}

/**
 * An amount as a decimal string of digits only. An exponent, a fraction or a sign is refused,
 * so that a number the query node printed in another form can't be read as a wrong amount.
 */
export function parseAmountString(s: unknown): string {
  if (typeof s !== 'string' || !/^\d+$/.test(s)) {
    throw malformed(`amount ${JSON.stringify(s)}`);
  }
  return s.replace(/^0+(?=\d)/, '');
}

function str(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value) throw malformed(`${what} missing`);
  return value;
}

function int(value: unknown, what: string): number {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const n = Number(value);
    if (Number.isSafeInteger(n)) return n;
  }
  throw malformed(`${what} missing`);
}

function optStr(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

interface RawEvent {
  block?: { blockId?: unknown; datetime?: unknown; hash?: unknown } | null;
  extrinsic?: { extrinsicHash?: unknown; callIdText?: unknown } | null;
}

function eventBlock(
  event: RawEvent | null | undefined,
  what: string,
): { block: number; atMs: number } {
  if (!event?.block) throw malformed(`${what}: block missing`);
  return {
    block: int(event.block.blockId, `${what}: block number`),
    atMs: parseIndexerDatetime(
      str(event.block.datetime, `${what}: block time`),
    ),
  };
}

interface Connection<T> {
  totalCount?: number;
  pageInfo?: { hasNextPage: boolean; endCursor: string | null };
  nodes: T[];
}

/** Every page of a connection, following `endCursor` until `hasNextPage` is false. */
async function allPages<T>(
  fetchPage: (after: string | null) => Promise<Connection<T>>,
  onPage?: (nodes: T[], totalCount: number | undefined) => void | Promise<void>,
): Promise<T[]> {
  const out: T[] = [];
  let after: string | null = null;
  for (;;) {
    const page = await fetchPage(after);
    if (!page || !Array.isArray(page.nodes)) throw malformed('a page');
    out.push(...page.nodes);
    await onPage?.(page.nodes, page.totalCount);
    if (!page.pageInfo?.hasNextPage) return out;
    if (!page.pageInfo.endCursor || page.pageInfo.endCursor === after) {
      throw malformed('a page cursor');
    }
    after = page.pageInfo.endCursor;
  }
}

// ---------------------------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------------------------

export const ASSETS_QUERY = `query Assets($first: Int!, $offset: Int!, $filter: ConfidentialAssetFilter) {
  confidentialAssets(orderBy: ASSET_ID_DESC, first: $first, offset: $offset, filter: $filter) {
    totalCount
    nodes {
      assetId
      name
      symbol
      decimals
      creatorId
      totalSupply
      holders { totalCount }
      mediators { totalCount }
      encryptionKeys { totalCount }
      createdEvent { block { blockId datetime } }
    }
  }
}`;

/** A confidential asset as the indexer lists it. Every field is public chain data. */
export interface IndexedAsset {
  assetId: number;
  /** User text: render as text only. */
  name: string | null;
  symbol: string | null;
  decimals: number;
  /** In the smallest unit. Public because minting is. */
  totalSupply: string;
  creatorDid: string | null;
  /** Accounts registered for the asset. */
  holderCount: number;
  mediatorCount: number;
  encryptionKeyCount: number;
  createdBlock: number;
  createdAtMs: number;
}

/** The `ConfidentialAssetFilter` for a search box: name, symbol, and an exact asset ID. */
export function assetSearchFilter(
  search: string,
): Record<string, unknown> | null {
  const s = search.trim();
  if (!s) return null;
  const or: Record<string, unknown>[] = [
    { name: { includesInsensitive: s } },
    { symbol: { includesInsensitive: s } },
  ];
  if (isAssetId(s)) {
    or.unshift({ assetId: { equalTo: Number(s) } });
  }
  return { or };
}

interface RawAsset {
  assetId: unknown;
  name: unknown;
  symbol: unknown;
  decimals: unknown;
  creatorId: unknown;
  totalSupply: unknown;
  holders?: { totalCount?: unknown } | null;
  mediators?: { totalCount?: unknown } | null;
  encryptionKeys?: { totalCount?: unknown } | null;
  createdEvent?: RawEvent | null;
}

export function parseAssetRow(raw: RawAsset): IndexedAsset {
  const created = eventBlock(raw.createdEvent, 'asset creation');
  return {
    assetId: int(raw.assetId, 'asset ID'),
    name: optStr(raw.name),
    symbol: optStr(raw.symbol),
    decimals: int(raw.decimals, 'decimals'),
    totalSupply: parseAmountString(raw.totalSupply),
    creatorDid: optStr(raw.creatorId),
    holderCount: int(raw.holders?.totalCount, 'holder count'),
    mediatorCount: int(raw.mediators?.totalCount, 'mediator count'),
    encryptionKeyCount: int(raw.encryptionKeys?.totalCount, 'key count'),
    createdBlock: created.block,
    createdAtMs: created.atMs,
  };
}

/** One page of the network's confidential assets, newest first, optionally searched. */
export async function fetchAssets(
  client: IndexerClient,
  {
    search = '',
    first = 25,
    offset = 0,
    signal,
  }: { search?: string; first?: number; offset?: number; signal?: AbortSignal },
): Promise<{ rows: IndexedAsset[]; totalCount: number }> {
  const filter = assetSearchFilter(search);
  const data = await client.query<{
    confidentialAssets: Connection<RawAsset> | null;
  }>(
    ASSETS_QUERY,
    { first, offset, ...(filter ? { filter } : {}) },
    { signal },
  );
  const page = data.confidentialAssets;
  if (!page || !Array.isArray(page.nodes)) throw malformed('asset list');
  return {
    rows: page.nodes.map(parseAssetRow),
    totalCount: int(page.totalCount, 'asset count'),
  };
}

// ---------------------------------------------------------------------------------------------
// Legs
// ---------------------------------------------------------------------------------------------

/** Settlement statuses whose legs can still need an action from a party. */
export const OPEN_SETTLEMENT_STATUSES = ['Pending', 'Executed', 'Rejected'];

/**
 * The status of a settlement the chain has finished with (`ConfidentialSettlementStatusEnum`
 * `Finalized`, checked against the local SubQuery v20 schema): the chain no longer holds its
 * legs, the indexer keeps their encrypted bytes.
 */
export const FINISHED_SETTLEMENT_STATUSES = ['Finalized'];

export type AffirmationParty = 'Sender' | 'Receiver' | 'Mediator';

/** One `ConfidentialLegAffirmation` row. A party that has not affirmed has no row. */
export interface IndexedAffirmation {
  party: AffirmationParty;
  /** A mediator's index; `null` for sender and receiver. */
  keyIndex: number | null;
  /** `Affirmed`, `Rejected`, `Reverted` or `Finalized`. */
  status: string;
}

export interface IndexedLeg {
  settlementId: string;
  legId: number;
  /** The encrypted leg: bare payload hex, without the SCALE length prefix. */
  encryptedData: string;
  createdEventId: string;
  createdBlock: number;
  createdAtMs: number;
  settlement: {
    status: string;
    memo: string | null;
    legCount: number;
  };
  affirmations: IndexedAffirmation[];
}

const LEG_FIELDS = `
      settlementId
      legId
      encryptedData
      createdEventId
      createdEvent { block { blockId datetime } }
      affirmations { nodes { party keyIndex status } }`;

export const OPEN_LEGS_QUERY = `query OpenLegs($after: Cursor, $statuses: [ConfidentialSettlementStatusEnum!]!, $afterEventId: String!) {
  confidentialLegs(
    orderBy: [CREATED_EVENT_ID_ASC, ID_ASC]
    first: ${PAGE_SIZE}
    after: $after
    filter: { settlement: { status: { in: $statuses } }, createdEventId: { greaterThan: $afterEventId } }
  ) {
    totalCount
    pageInfo { hasNextPage endCursor }
    nodes {${LEG_FIELDS}
      settlement { status memo legCount }
    }
  }
}`;

interface RawAffirmation {
  party: unknown;
  keyIndex: unknown;
  status: unknown;
}

interface RawLeg {
  settlementId: unknown;
  legId: unknown;
  encryptedData: unknown;
  createdEventId: unknown;
  createdEvent?: RawEvent | null;
  affirmations?: { nodes?: RawAffirmation[] } | null;
  settlement?: { status?: unknown; memo?: unknown; legCount?: unknown } | null;
}

const PARTIES: ReadonlySet<string> = new Set([
  'Sender',
  'Receiver',
  'Mediator',
]);

function parseAffirmation(raw: RawAffirmation): IndexedAffirmation {
  const party = str(raw.party, 'affirmation party');
  if (!PARTIES.has(party)) throw malformed(`affirmation party "${party}"`);
  return {
    party: party as AffirmationParty,
    keyIndex:
      raw.keyIndex === null || raw.keyIndex === undefined
        ? null
        : int(raw.keyIndex, 'mediator index'),
    status: str(raw.status, 'affirmation status'),
  };
}

export function parseLegRow(
  raw: RawLeg,
  settlement?: IndexedLeg['settlement'],
): IndexedLeg {
  const created = eventBlock(raw.createdEvent, 'leg creation');
  const s = settlement ?? {
    status: str(raw.settlement?.status, 'settlement status'),
    memo: optStr(raw.settlement?.memo),
    legCount: int(raw.settlement?.legCount, 'leg count'),
  };
  return {
    settlementId: str(raw.settlementId, 'settlement ID'),
    legId: int(raw.legId, 'leg ID'),
    encryptedData: str(raw.encryptedData, 'encrypted leg'),
    createdEventId: str(raw.createdEventId, 'leg event'),
    createdBlock: created.block,
    createdAtMs: created.atMs,
    settlement: s,
    affirmations: (raw.affirmations?.nodes ?? []).map(parseAffirmation),
  };
}

/**
 * Every leg of a settlement in one of `statuses` (default `Pending`, `Executed` and
 * `Rejected`), oldest first, after `afterEventId` (a leg's `createdEventId`). The same request
 * for every user: nothing in it says which account is asking.
 */
export async function fetchOpenLegs(
  client: IndexerClient,
  {
    afterEventId,
    statuses = OPEN_SETTLEMENT_STATUSES,
    onPage,
    signal,
  }: {
    afterEventId?: string;
    /** Settlement statuses (`ConfidentialSettlementStatusEnum` values). */
    statuses?: readonly string[];
    /** Called with each page, in order, before the next is fetched. */
    onPage?: (
      legs: IndexedLeg[],
      totalCount: number | undefined,
    ) => void | Promise<void>;
    signal?: AbortSignal;
  } = {},
): Promise<IndexedLeg[]> {
  const out: IndexedLeg[] = [];
  await allPages<RawLeg>(
    async (after) =>
      (
        await client.query<{ confidentialLegs: Connection<RawLeg> | null }>(
          OPEN_LEGS_QUERY,
          {
            after,
            statuses: [...statuses],
            afterEventId: afterEventId ?? '',
          },
          { signal },
        )
      ).confidentialLegs ?? { nodes: null as unknown as RawLeg[] },
    async (nodes, totalCount) => {
      const legs = nodes.map((n) => parseLegRow(n));
      out.push(...legs);
      await onPage?.(legs, totalCount);
    },
  );
  return out;
}

export const SETTLEMENT_LEGS_QUERY = `query SettlementLegs($id: String!) {
  confidentialSettlement(id: $id) {
    id
    status
    memo
    legCount
    legs(orderBy: LEG_ID_ASC) {
      nodes {${LEG_FIELDS}
      }
    }
  }
}`;

export interface IndexedSettlement {
  settlementId: string;
  status: string;
  memo: string | null;
  legCount: number;
  legs: IndexedLeg[];
}

/**
 * A settlement and its legs, also once the chain has removed them (`Finalized`): the indexer
 * keeps the encrypted legs. `null` if the indexer has no such settlement.
 */
export async function fetchSettlementLegs(
  client: IndexerClient,
  settlementId: string,
  opts?: { signal?: AbortSignal },
): Promise<IndexedSettlement | null> {
  const data = await client.query<{
    confidentialSettlement:
      | (RawLeg['settlement'] & {
          id: unknown;
          legs?: { nodes?: RawLeg[] } | null;
        })
      | null;
  }>(SETTLEMENT_LEGS_QUERY, { id: settlementId }, opts);
  const raw = data.confidentialSettlement;
  if (!raw) return null;
  const settlement = {
    status: str(raw.status, 'settlement status'),
    memo: optStr(raw.memo),
    legCount: int(raw.legCount, 'leg count'),
  };
  return {
    settlementId: str(raw.id, 'settlement ID'),
    ...settlement,
    legs: (raw.legs?.nodes ?? []).map((n) => parseLegRow(n, settlement)),
  };
}

// ---------------------------------------------------------------------------------------------
// Settlements (the observer view: public data only)
// ---------------------------------------------------------------------------------------------

/** The statuses the indexer gives a settlement (`ConfidentialSettlementStatusEnum`). */
export const SETTLEMENT_STATUSES = [
  'Pending',
  'Executed',
  'Rejected',
  'Finalized',
] as const;

export type IndexedSettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

const STATUS_SET: ReadonlySet<string> = new Set(SETTLEMENT_STATUSES);

export const SETTLEMENTS_QUERY = `query Settlements($first: Int!, $offset: Int!, $filter: ConfidentialSettlementFilter) {
  confidentialSettlements(orderBy: [CREATED_EVENT_ID_DESC, ID_ASC], first: $first, offset: $offset, filter: $filter) {
    totalCount
    nodes {
      id
      status
      memo
      legCount
      createdEvent { block { blockId datetime } }
      legs(orderBy: LEG_ID_ASC) { nodes { legId encryptedData } }
    }
  }
}`;

/** One settlement as anyone can read it: no field of it needs a key. */
export interface IndexedSettlementRow {
  settlementId: string;
  status: IndexedSettlementStatus;
  memo: string | null;
  legCount: number;
  createdBlock: number;
  createdAtMs: number;
  /** Each leg's encrypted bytes: bare payload hex (`legBytesFromIndexerHex`). */
  legs: { legId: number; encryptedData: string }[];
}

interface RawSettlementRow {
  id: unknown;
  status: unknown;
  memo: unknown;
  legCount: unknown;
  createdEvent?: RawEvent | null;
  legs?: { nodes?: { legId: unknown; encryptedData: unknown }[] } | null;
}

function settlementStatus(value: unknown): IndexedSettlementStatus {
  const status = str(value, 'settlement status');
  if (!STATUS_SET.has(status)) {
    throw malformed(`settlement status "${status}"`);
  }
  return status as IndexedSettlementStatus;
}

export function parseSettlementRow(
  raw: RawSettlementRow,
): IndexedSettlementRow {
  const created = eventBlock(raw.createdEvent, 'settlement creation');
  if (!raw.legs || !Array.isArray(raw.legs.nodes)) {
    throw malformed('settlement legs missing');
  }
  return {
    settlementId: str(raw.id, 'settlement ID'),
    status: settlementStatus(raw.status),
    memo: optStr(raw.memo),
    legCount: int(raw.legCount, 'leg count'),
    createdBlock: created.block,
    createdAtMs: created.atMs,
    legs: raw.legs.nodes.map((leg) => ({
      legId: int(leg.legId, 'leg ID'),
      encryptedData: str(leg.encryptedData, 'encrypted leg'),
    })),
  };
}

/**
 * One page of settlements, newest first, optionally of one status. The same request for every
 * visitor: nothing in it names an account.
 */
export async function fetchSettlements(
  client: IndexerClient,
  {
    status,
    first = 25,
    offset = 0,
    signal,
  }: {
    status?: IndexedSettlementStatus;
    first?: number;
    offset?: number;
    signal?: AbortSignal;
  } = {},
): Promise<{ rows: IndexedSettlementRow[]; totalCount: number }> {
  const data = await client.query<{
    confidentialSettlements: Connection<RawSettlementRow> | null;
  }>(
    SETTLEMENTS_QUERY,
    {
      first: Math.min(first, PAGE_SIZE),
      offset,
      // The indexer refuses a null filter: leave it out for every status.
      ...(status ? { filter: { status: { equalTo: status } } } : {}),
    },
    { signal },
  );
  const page = data.confidentialSettlements;
  if (!page || !Array.isArray(page.nodes)) throw malformed('settlements');
  return {
    rows: page.nodes.map(parseSettlementRow),
    totalCount: int(page.totalCount, 'settlement count'),
  };
}

export const SETTLEMENT_COUNTS_QUERY = `query SettlementCounts {
${SETTLEMENT_STATUSES.map(
  (s) =>
    `  ${s.toLowerCase()}: confidentialSettlements(filter: { status: { equalTo: ${s} } }) { totalCount }`,
).join('\n')}
}`;

/** How many settlements the indexer has in each status, in one request. */
export async function fetchSettlementCounts(
  client: IndexerClient,
  opts?: { signal?: AbortSignal },
): Promise<Record<IndexedSettlementStatus, number>> {
  const data = await client.query<
    Record<string, { totalCount?: unknown } | null>
  >(SETTLEMENT_COUNTS_QUERY, {}, opts);
  const out = {} as Record<IndexedSettlementStatus, number>;
  for (const s of SETTLEMENT_STATUSES) {
    out[s] = int(data[s.toLowerCase()]?.totalCount, `${s} count`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Account state updates
// ---------------------------------------------------------------------------------------------

export const UPDATES_BY_PREFIX_QUERY = `query UpdatesByPrefix($prefixes: [Int!]!, $after: Cursor) {
  confidentialAccountStateUpdates(filter: { nullifierPrefix: { in: $prefixes } }, orderBy: ID_ASC, first: ${PAGE_SIZE}, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      kind
      nullifier
      amount
      leaf { leafIndex value }
      leg {
        settlementId
        legId
        encryptedData
        settlement { status memo }
      }
      createdEvent {
        block { blockId datetime }
        extrinsic { extrinsicHash callIdText }
      }
    }
  }
}`;

/** One `ConfidentialAccountStateUpdate`. Which account made it is not in it for a leg. */
export interface IndexedUpdate {
  /** The leaf index, zero-padded (`"0000001210"`). */
  id: string;
  kind: string;
  /** `0x` + lowercase hex. */
  nullifier: string;
  /** Public for `AssetMinting` only; `null` otherwise. */
  amount: string | null;
  leafIndex: string;
  /** The account tree leaf the update inserted (the new state's commitment). */
  commitment: string;
  leg: {
    settlementId: string;
    legId: number;
    encryptedData: string;
    settlementStatus: string;
    memo: string | null;
  } | null;
  block: number;
  /** `null` when the source gives no time (the chain source). */
  atMs: number | null;
  extrinsicHash: string | null;
  call: string | null;
}

interface RawUpdate {
  id: unknown;
  kind: unknown;
  nullifier: unknown;
  amount: unknown;
  leaf?: { leafIndex?: unknown; value?: unknown } | null;
  leg?: {
    settlementId?: unknown;
    legId?: unknown;
    encryptedData?: unknown;
    settlement?: { status?: unknown; memo?: unknown } | null;
  } | null;
  createdEvent?: RawEvent | null;
}

export function parseUpdateRow(raw: RawUpdate): IndexedUpdate {
  const created = eventBlock(raw.createdEvent, 'state update');
  const leg = raw.leg
    ? {
        settlementId: str(raw.leg.settlementId, 'settlement ID'),
        legId: int(raw.leg.legId, 'leg ID'),
        encryptedData: str(raw.leg.encryptedData, 'encrypted leg'),
        settlementStatus: str(raw.leg.settlement?.status, 'settlement status'),
        memo: optStr(raw.leg.settlement?.memo),
      }
    : null;
  return {
    id: str(raw.id, 'update ID'),
    kind: str(raw.kind, 'update kind'),
    nullifier: str(raw.nullifier, 'nullifier').toLowerCase(),
    amount:
      raw.amount === null || raw.amount === undefined
        ? null
        : parseAmountString(raw.amount),
    leafIndex: parseAmountString(raw.leaf?.leafIndex),
    commitment: str(raw.leaf?.value, 'update leaf').toLowerCase(),
    leg,
    block: created.block,
    atMs: created.atMs,
    extrinsicHash: optStr(raw.createdEvent?.extrinsic?.extrinsicHash),
    call: optStr(raw.createdEvent?.extrinsic?.callIdText),
  };
}

/**
 * Every state update whose nullifier starts with one of `prefixes` (the first two bytes,
 * big-endian, as `nullifierPrefix()` computes them), keyed by nullifier. Asking by prefix
 * fetches whole buckets, so the request does not name the account's nullifiers; whoever runs
 * the indexer still sees which buckets one client reads.
 */
export async function fetchUpdatesByPrefixes(
  client: IndexerClient,
  prefixes: number[],
  opts?: { signal?: AbortSignal },
): Promise<Map<string, IndexedUpdate>> {
  const out = new Map<string, IndexedUpdate>();
  if (prefixes.length === 0) return out;
  await allPages<RawUpdate>(
    async (after) =>
      (
        await client.query<{
          confidentialAccountStateUpdates: Connection<RawUpdate> | null;
        }>(UPDATES_BY_PREFIX_QUERY, { prefixes, after }, opts)
      ).confidentialAccountStateUpdates ?? {
        nodes: null as unknown as RawUpdate[],
      },
    (nodes) => {
      for (const raw of nodes) {
        // A registration has no nullifier and is never asked for by prefix.
        if (raw.nullifier === null || raw.nullifier === undefined) continue;
        const row = parseUpdateRow(raw);
        out.set(row.nullifier, row);
      }
    },
  );
  return out;
}
