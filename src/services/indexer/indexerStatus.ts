/**
 * Which indexer is this, and can the app use it?
 *
 * The polymesh-subquery version is not in `_metadata` (whose `indexerNodeVersion` and
 * `queryNodeVersion` are SubQuery's own): it is the `subqueryVersions` entity. The detection
 * also reads the fields of the three types the features use, so that a later version that
 * renames one is refused rather than misread. The query uses only `_metadata`,
 * `subqueryVersions` and `__type`, which every version so far has.
 */

import type { IndexerClient } from './indexerClient';
import { IndexerError } from './indexerClient';

/** The first polymesh-subquery version with the confidential account state updates. */
export const MIN_INDEXER_VERSION = '20.0.0-alpha.5';

/** The types, and their fields, that the features read. */
export const REQUIRED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  ConfidentialAccountStateUpdate: [
    'kind',
    'nullifier',
    'nullifierPrefix',
    'legId',
    'leafId',
    'amount',
  ],
  ConfidentialLeg: ['encryptedData', 'affirmations'],
  ConfidentialAccountAsset: ['identityId', 'counter', 'initialUpdateId'],
};

export const INDEXER_INFO_QUERY = `query IndexerInfo {
  _metadata {
    lastProcessedHeight
    lastProcessedTimestamp
    targetHeight
    genesisHash
    chain
    specName
    indexerHealthy
    lastFinalizedVerifiedHeight
  }
  subqueryVersions {
    nodes {
      version
    }
  }
  stateUpdate: __type(name: "ConfidentialAccountStateUpdate") {
    fields {
      name
    }
  }
  leg: __type(name: "ConfidentialLeg") {
    fields {
      name
    }
  }
  accountAsset: __type(name: "ConfidentialAccountAsset") {
    fields {
      name
    }
  }
}`;

interface IndexerInfoResponse {
  _metadata: {
    lastProcessedHeight: number | null;
    lastProcessedTimestamp: string | null;
    targetHeight: number | null;
    genesisHash: string | null;
    chain: string | null;
    specName: string | null;
    indexerHealthy: boolean | null;
    lastFinalizedVerifiedHeight: number | null;
  } | null;
  subqueryVersions: { nodes: { version: string }[] } | null;
  stateUpdate: { fields: { name: string }[] | null } | null;
  leg: { fields: { name: string }[] | null } | null;
  accountAsset: { fields: { name: string }[] | null } | null;
}

/** What the detection query returns, as plain values. */
export interface IndexerInfo {
  lastProcessedHeight: number;
  /** ms since the epoch, or `null` if the indexer gave none. */
  lastProcessedTimestamp: number | null;
  targetHeight: number | null;
  genesisHash: string;
  chain: string | null;
  specName: string | null;
  indexerHealthy: boolean | null;
  lastFinalizedVerifiedHeight: number | null;
  /** Every `subqueryVersions` row. */
  versions: string[];
  /** The field names of each required type, or `null` if the indexer has no such type. */
  fields: Record<string, string[] | null>;
}

function fieldNames(
  type: { fields: { name: string }[] | null } | null,
): string[] | null {
  if (!type || !Array.isArray(type.fields)) return null;
  return type.fields.map((f) => f.name);
}

/** Reads the indexer's metadata, versions and schema in one request. */
export async function readIndexerInfo(
  client: IndexerClient,
  opts?: { signal?: AbortSignal },
): Promise<IndexerInfo> {
  const data = await client.query<IndexerInfoResponse>(
    INDEXER_INFO_QUERY,
    {},
    opts,
  );
  const meta = data._metadata;
  if (
    !meta ||
    typeof meta.lastProcessedHeight !== 'number' ||
    typeof meta.genesisHash !== 'string'
  ) {
    throw new IndexerError(
      'Malformed',
      'The indexer reported no height or genesis hash.',
    );
  }
  const timestamp =
    meta.lastProcessedTimestamp === null ||
    meta.lastProcessedTimestamp === undefined
      ? null
      : Number(meta.lastProcessedTimestamp);
  return {
    lastProcessedHeight: meta.lastProcessedHeight,
    lastProcessedTimestamp:
      timestamp !== null && Number.isFinite(timestamp) ? timestamp : null,
    targetHeight: meta.targetHeight ?? null,
    genesisHash: meta.genesisHash,
    chain: meta.chain ?? null,
    specName: meta.specName ?? null,
    indexerHealthy: meta.indexerHealthy ?? null,
    lastFinalizedVerifiedHeight: meta.lastFinalizedVerifiedHeight ?? null,
    versions: (data.subqueryVersions?.nodes ?? [])
      .map((n) => n?.version)
      .filter((v): v is string => typeof v === 'string'),
    fields: {
      ConfidentialAccountStateUpdate: fieldNames(data.stateUpdate),
      ConfidentialLeg: fieldNames(data.leg),
      ConfidentialAccountAsset: fieldNames(data.accountAsset),
    },
  };
}

interface ParsedVersion {
  core: [number, number, number];
  pre: (number | string)[];
}

const SEMVER =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

function parseVersion(v: string): ParsedVersion | null {
  const m = SEMVER.exec(v.trim());
  if (!m) return null;
  return {
    core: [Number(m[1]), Number(m[2]), Number(m[3])],
    pre: m[4]
      ? m[4].split('.').map((id) => (/^\d+$/.test(id) ? Number(id) : id))
      : [],
  };
}

/**
 * Compares two versions by semver precedence, prerelease included (numeric identifiers as
 * numbers). An unparsable string is lower than any version.
 */
export function compareIndexerVersions(a: string, b: string): -1 | 0 | 1 {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) {
    if (!pa && !pb) return 0;
    return pa ? 1 : -1;
  }
  for (let i = 0; i < 3; i++) {
    if (pa.core[i] !== pb.core[i]) return pa.core[i] < pb.core[i] ? -1 : 1;
  }
  // A version without a prerelease is higher than one with.
  if (pa.pre.length === 0 || pb.pre.length === 0) {
    if (pa.pre.length === pb.pre.length) return 0;
    return pa.pre.length === 0 ? 1 : -1;
  }
  const n = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < n; i++) {
    const x = pa.pre[i];
    const y = pb.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x < y ? -1 : 1;
    // Numeric identifiers are lower than alphanumeric ones.
    if (typeof x === 'number') return -1;
    if (typeof y === 'number') return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** The highest of `versions`, or `undefined` for none. */
export function highestVersion(versions: string[]): string | undefined {
  let best: string | undefined;
  for (const v of versions) {
    if (best === undefined || compareIndexerVersions(v, best) > 0) best = v;
  }
  return best;
}

export type IndexerRefusal = 'wrong-network' | 'older' | 'missing-fields';

export type IndexerSupport =
  | { supported: true; version: string }
  | { supported: false; reason: IndexerRefusal; version?: string };

/**
 * Whether the app can use this indexer with the connected chain, checked in this order: the
 * same network (genesis hash), a version at or above `MIN_INDEXER_VERSION`, and every required
 * type and field.
 */
export function decideIndexerSupport(
  info: Pick<IndexerInfo, 'genesisHash' | 'versions' | 'fields'>,
  chainGenesisHash: string,
): IndexerSupport {
  const version = highestVersion(info.versions);
  const withVersion = version !== undefined ? { version } : {};
  if (info.genesisHash.toLowerCase() !== chainGenesisHash.toLowerCase()) {
    return { supported: false, reason: 'wrong-network', ...withVersion };
  }
  if (
    version === undefined ||
    compareIndexerVersions(version, MIN_INDEXER_VERSION) < 0
  ) {
    return { supported: false, reason: 'older', ...withVersion };
  }
  for (const [type, required] of Object.entries(REQUIRED_FIELDS)) {
    const have = info.fields[type];
    if (!have || required.some((f) => !have.includes(f))) {
      return { supported: false, reason: 'missing-fields', ...withVersion };
    }
  }
  return { supported: true, version };
}

export type IndexerLagLevel = 'synced' | 'behind' | 'far-behind';

/** Up to this many blocks behind the finalized head counts as in sync. */
export const SYNCED_MAX_BLOCKS = 2;
/** Up to this many blocks behind counts as behind; more is far behind. */
export const BEHIND_MAX_BLOCKS = 100;

export interface IndexerLag {
  blocksBehind: number;
  approxMs: number;
  level: IndexerLagLevel;
  /** The indexer has processed blocks the chain has not finalized yet. */
  aheadOfFinalized: boolean;
}

/**
 * How far the indexer is behind the chain's finalized head (the block every state check reads
 * at). The indexer runs ahead of finality, so it can be ahead: that is 0 blocks behind.
 */
export function indexerLag({
  lastProcessedHeight,
  finalizedNumber,
  blockTimeMs,
}: {
  lastProcessedHeight: number;
  finalizedNumber: number;
  blockTimeMs: number;
}): IndexerLag {
  const blocksBehind = Math.max(0, finalizedNumber - lastProcessedHeight);
  let level: IndexerLagLevel = 'synced';
  if (blocksBehind > BEHIND_MAX_BLOCKS) level = 'far-behind';
  else if (blocksBehind > SYNCED_MAX_BLOCKS) level = 'behind';
  return {
    blocksBehind,
    approxMs: blocksBehind * blockTimeMs,
    level,
    aheadOfFinalized: lastProcessedHeight > finalizedNumber,
  };
}
