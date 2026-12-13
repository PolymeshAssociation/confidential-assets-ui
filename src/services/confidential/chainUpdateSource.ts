/**
 * An update source that needs nothing but a node: the chain's own `AccountStateUpdated` events.
 *
 * Recovery's slow path (`stateRecovery.ts`), for when there is no indexer, or when the indexer
 * withheld or changed an update. It finds the blocks in which the account tree grew above a
 * leaf index, reads the public events of exactly those blocks, and matches nullifiers here. The
 * requests depend only on that leaf index and on public chain data, never on which updates are
 * the account's: the node is not sent a nullifier, a commitment or a key.
 *
 * Reads, all at block hashes (`chain_getBlockHash`):
 * - `confidentialAssets.nextAccountLeafIndex` as a raw `state_getStorage` of its fixed key,
 *   decoded as a little-endian u64 (absent: 0). Raw on purpose: no metadata is fetched for the
 *   older runtimes of old blocks. A bisection over these finds the blocks where the tree grew.
 * - `system.events` of each such block: `ConfidentialAssets.AccountStateUpdated { leafIndex,
 *   accountCommitment, updateAction }`, matched by section and method names (not `.is()`, the
 *   block may be on an older runtime), and `SettlementCreated { settlementRef, legs }`.
 * - For an update that moves an amount: its encrypted leg, from
 *   `confidentialAssets.settlementLegs(ref, legId)` at the finalized block, else at the parent of
 *   the update's block, else from `SettlementCreated` in the update's own block (an instant
 *   settlement created and executed at once).
 *
 * Nothing here is trusted either: the walk checks each update's commitment against the chain's
 * `accountLeaves` at the finalized block before applying it.
 *
 * A node that discards old state (a non-archive node keeps about the last 256 blocks) can't
 * answer for older blocks: the source then reports `history-pruned`, with the oldest block it
 * could read and how many of the needed leaves are older.
 */

import type { IndexedUpdate } from '@/services/indexer';
import { errorText } from '@/utils/error';
import { isHex32, without0x } from '@/utils/hex';
import { AMOUNTLESS_KINDS } from '@/workers/dartProtocol';
import type { ApiPromise } from '@polkadot/api';
import type { FinalizedBlock } from './finalizedBlock';
import type { UpdateSource } from './updateSource';

/** Leaves above the start leaf this source will explain in one index. */
export const CHAIN_SOURCE_MAX_LEAVES = 4_096n;
/** RPC reads per `lookup` call; past it, `read-budget` (call `lookup` again to continue). */
export const CHAIN_SOURCE_MAX_READS = 60_000;
/** Reads in flight at once. */
export const CHAIN_SOURCE_CONCURRENCY = 4;
/** Retries per read, for transport errors only, with a doubling delay. */
export const CHAIN_SOURCE_RETRIES = 3;

export type ChainSourceFailure =
  | { kind: 'history-pruned'; oldestStateBlock: number; missingLeaves: string }
  | { kind: 'too-many-leaves'; leaves: string }
  | { kind: 'read-budget'; readsUsed: number };

export class ChainSourceError extends Error {
  readonly failure: ChainSourceFailure;
  constructor(failure: ChainSourceFailure) {
    super(`The chain source stopped: ${failure.kind}.`);
    this.name = 'ChainSourceError';
    this.failure = failure;
  }
}

/** One event of a block: its pallet, its name, and `event.data.toJSON()`. */
export interface NodeEvent {
  section: string;
  method: string;
  data: unknown;
}

/** What the source asks of a node. Every call is one read. */
export interface ChainNode {
  /** `confidentialAssets.nextAccountLeafIndex`'s storage key. */
  nextLeafKey: string;
  blockHash(block: number): Promise<string>;
  /** `state_getStorage(key, at)` as hex; `'0x'` when absent. */
  storage(key: string, at: string): Promise<string>;
  events(at: string): Promise<NodeEvent[]>;
  /** `settlementLegs(ref, legId)` at `at`: the bare payload as hex, or `null`. */
  settlementLeg(
    at: string,
    settlementRef: string,
    legId: number,
  ): Promise<string | null>;
}

/** The `ChainNode` of a polkadot.js API. */
export function polkadotChainNode(api: ApiPromise): ChainNode {
  return {
    nextLeafKey: api.query.confidentialAssets.nextAccountLeafIndex.key(),
    blockHash: async (block) =>
      (await api.rpc.chain.getBlockHash(block)).toHex(),
    storage: async (key, at) => {
      const value = await api.rpc.state.getStorage(key, at);
      return (value as { toHex(): string } | null)?.toHex() ?? '0x';
    },
    events: async (at) => {
      const records = await (await api.at(at)).query.system.events();
      return records.map(({ event }) => ({
        section: event.section,
        method: event.method,
        data: event.data.toJSON(),
      }));
    },
    settlementLeg: async (at, settlementRef, legId) => {
      const leg = await (
        await api.at(at)
      ).query.confidentialAssets.settlementLegs(settlementRef, legId);
      return leg.isSome ? leg.unwrap().toHex() : null;
    },
  };
}

/** A storage error that says the node no longer holds the block's state. */
export function isDiscardedStateError(err: unknown): boolean {
  const message = errorText(err);
  return /State already discarded|UnknownBlock|unknown Block/i.test(message);
}

/** A little-endian u64 from storage hex; absent (`'0x'`) is 0. */
export function decodeU64Le(hex: string): bigint {
  const digits = without0x(hex);
  if (digits.length === 0) return 0n;
  if (!/^[0-9a-fA-F]{16}/.test(digits)) {
    throw new Error('nextAccountLeafIndex: expected 8 bytes.');
  }
  let value = 0n;
  for (let i = 7; i >= 0; i--) {
    value =
      (value << 8n) | BigInt(parseInt(digits.slice(i * 2, i * 2 + 2), 16));
  }
  return value;
}

function u64OrNull(value: unknown): bigint | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
    return BigInt(value);
  if (typeof value === 'string' && /^(0x[0-9a-fA-F]+|\d+)$/.test(value))
    return BigInt(value);
  return null;
}

function hex32(value: unknown): string | null {
  return typeof value === 'string' && isHex32(value)
    ? value.toLowerCase()
    : null;
}

/** `assetMinting` → `AssetMinting` (polkadot.js writes enum variants in camel case in JSON). */
function variantName(key: string): string {
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/**
 * One `AccountStateUpdated` event as an update, from its `data.toJSON()`. `'registration'` for
 * an `AccountAssetRegistration` (it has no nullifier), `null` for anything that doesn't parse.
 */
export function parseAccountStateUpdated(
  data: unknown,
  block: number,
): IndexedUpdate | 'registration' | null {
  if (!Array.isArray(data) || data.length < 3) return null;
  const leafIndex = u64OrNull(data[0]);
  const commitment = hex32(data[1]);
  const action = data[2] as Record<string, unknown> | null;
  if (
    leafIndex === null ||
    !commitment ||
    !action ||
    typeof action !== 'object'
  )
    return null;
  const keys = Object.keys(action);
  if (keys.length !== 1) return null;
  const kind = variantName(keys[0]);
  if (kind === 'AccountAssetRegistration') return 'registration';
  const body = action[keys[0]] as Record<string, unknown> | null;
  const nullifier = hex32(body?.nullifier);
  if (!body || !nullifier) return null;
  const base = {
    id: leafIndex.toString().padStart(10, '0'),
    kind,
    nullifier,
    leafIndex: leafIndex.toString(),
    commitment,
    block,
    atMs: null,
    extrinsicHash: null,
    call: null,
  };
  if (kind === 'AssetMinting') {
    const amount = u64OrNull(body.amount);
    if (amount === null) return null;
    return { ...base, amount: amount.toString(), leg: null };
  }
  const legRef = body.legRef as Record<string, unknown> | null | undefined;
  const settlementId = hex32(legRef?.settlement);
  const legId = legRef?.legId;
  if (
    !settlementId ||
    typeof legId !== 'number' ||
    !Number.isSafeInteger(legId)
  )
    return null;
  return {
    ...base,
    amount: null,
    leg: {
      settlementId,
      legId,
      encryptedData: '',
      settlementStatus: 'Unknown',
      memo: null,
    },
  };
}

/** A `SettlementCreated` event's reference and bare leg payloads. */
export function parseSettlementCreated(
  data: unknown,
): { settlementRef: string; legs: string[] } | null {
  if (!Array.isArray(data) || data.length < 4) return null;
  const settlementRef = hex32(data[0]);
  const legs = data[3];
  if (!settlementRef || !Array.isArray(legs)) return null;
  if (!legs.every((l) => typeof l === 'string' && /^0x[0-9a-fA-F]*$/.test(l)))
    return null;
  return { settlementRef, legs: legs as string[] };
}

export interface ChainSourceProgress {
  blocksRead: number;
  blocksKnown: number;
  reads: number;
}

export interface ChainUpdateSource extends UpdateSource {
  name: 'chain';
  /** Reads made so far, over every `lookup`. */
  readonly readsUsed: number;
}

export function chainUpdateSource(params: {
  /** The node; or `node` for a custom reader (tests). */
  polkadotApi?: ApiPromise;
  node?: ChainNode;
  finalized: FinalizedBlock;
  onProgress?: (p: ChainSourceProgress) => void;
  maxLeaves?: bigint;
  maxReads?: number;
  concurrency?: number;
  retries?: number;
  /** The first retry's delay; doubled each time. */
  retryDelayMs?: number;
}): ChainUpdateSource {
  const {
    finalized,
    onProgress,
    maxLeaves = CHAIN_SOURCE_MAX_LEAVES,
    maxReads = CHAIN_SOURCE_MAX_READS,
    concurrency = CHAIN_SOURCE_CONCURRENCY,
    retries = CHAIN_SOURCE_RETRIES,
    retryDelayMs = 500,
  } = params;
  const node =
    params.node ??
    (params.polkadotApi ? polkadotChainNode(params.polkadotApi) : undefined);
  if (!node) throw new Error('chainUpdateSource needs a node.');

  let totalReads = 0;
  let lookupReads = 0;
  let inFlight = 0;
  const waiting: (() => void)[] = [];

  /** One read: counted, at most `concurrency` at once, transport errors retried. */
  const read = async <T>(fn: () => Promise<T>): Promise<T> => {
    while (inFlight >= concurrency) {
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    inFlight += 1;
    try {
      for (let attempt = 0; ; attempt++) {
        if (lookupReads >= maxReads) {
          throw new ChainSourceError({
            kind: 'read-budget',
            readsUsed: lookupReads,
          });
        }
        lookupReads += 1;
        totalReads += 1;
        try {
          return await fn();
        } catch (err) {
          if (isDiscardedStateError(err) || attempt >= retries) throw err;
          await new Promise((r) => setTimeout(r, retryDelayMs * 2 ** attempt));
        }
      }
    } finally {
      inFlight -= 1;
      waiting.shift()?.();
    }
  };

  const hashes = new Map<number, Promise<string>>([
    [finalized.number, Promise.resolve(finalized.hash)],
  ]);
  const hashOf = (block: number): Promise<string> => {
    let p = hashes.get(block);
    if (!p) {
      p = read(() => node.blockHash(block));
      hashes.set(block, p);
      p.catch(() => hashes.delete(block));
    }
    return p;
  };
  const nexts = new Map<number, Promise<bigint>>();
  /** `nextAccountLeafIndex` at `block`. */
  const nextAt = (block: number): Promise<bigint> => {
    let p = nexts.get(block);
    if (!p) {
      p = hashOf(block).then(async (hash) =>
        decodeU64Le(await read(() => node.storage(node.nextLeafKey, hash))),
      );
      nexts.set(block, p);
      p.catch(() => nexts.delete(block));
    }
    return p;
  };

  let oldest: number | undefined;
  /** The lowest block whose state the node still holds. */
  const oldestStateBlock = async (): Promise<number> => {
    if (oldest !== undefined) return oldest;
    try {
      await nextAt(0);
      oldest = 0;
      return 0;
    } catch (err) {
      if (!isDiscardedStateError(err)) throw err;
    }
    let lo = 0;
    let hi = finalized.number;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      try {
        await nextAt(mid);
        hi = mid;
      } catch (err) {
        if (!isDiscardedStateError(err)) throw err;
        lo = mid;
      }
    }
    oldest = hi;
    return hi;
  };

  /** Blocks found to insert wanted leaves, and those whose events were read. */
  const growth = new Set<number>();
  const blocksRead = new Set<number>();
  const byNullifier = new Map<string, IndexedUpdate>();
  const created = new Map<number, Map<string, string[]>>();
  /** The index explains every leaf above this one (up to the finalized block's). */
  let coveredAfter: bigint | null = null;

  const progress = () =>
    onProgress?.({
      blocksRead: blocksRead.size,
      blocksKnown: growth.size,
      reads: totalReads,
    });

  const explore = async (
    lo: number,
    hi: number,
    nLo: bigint,
    nHi: bigint,
    after: bigint,
    signal?: AbortSignal,
  ): Promise<void> => {
    signal?.throwIfAborted();
    if (nHi <= after + 1n) return;
    if (nLo === nHi) return;
    if (hi - lo === 1) {
      growth.add(hi);
      progress();
      return;
    }
    const mid = Math.floor((lo + hi) / 2);
    let nMid: bigint;
    try {
      nMid = await nextAt(mid);
    } catch (err) {
      // The node dropped this block's state while the run went on.
      if (!isDiscardedStateError(err)) throw err;
      throw new ChainSourceError({
        kind: 'history-pruned',
        oldestStateBlock: mid + 1,
        missingLeaves: (nHi - after - 1n).toString(),
      });
    }
    await Promise.all([
      explore(lo, mid, nLo, nMid, after, signal),
      explore(mid, hi, nMid, nHi, after, signal),
    ]);
  };

  const readBlock = async (block: number): Promise<void> => {
    const hash = await hashOf(block);
    let events: NodeEvent[];
    try {
      events = await read(() => node.events(hash));
    } catch (err) {
      if (!isDiscardedStateError(err)) throw err;
      throw new ChainSourceError({
        kind: 'history-pruned',
        oldestStateBlock: block + 1,
        missingLeaves: '0',
      });
    }
    for (const e of events) {
      if (e.section !== 'confidentialAssets') continue;
      if (e.method === 'AccountStateUpdated') {
        const update = parseAccountStateUpdated(e.data, block);
        if (update && update !== 'registration') {
          byNullifier.set(update.nullifier, update);
        }
      } else if (e.method === 'SettlementCreated') {
        const settlement = parseSettlementCreated(e.data);
        if (settlement) {
          const inBlock = created.get(block) ?? new Map<string, string[]>();
          inBlock.set(settlement.settlementRef, settlement.legs);
          created.set(block, inBlock);
        }
      }
    }
    blocksRead.add(block);
    progress();
  };

  const ensureIndex = async (
    after: bigint,
    signal?: AbortSignal,
  ): Promise<void> => {
    if (coveredAfter !== null && after >= coveredAfter) return;
    const nextF = await nextAt(finalized.number);
    const wanted = nextF - after - 1n;
    if (wanted <= 0n) {
      coveredAfter = after;
      return;
    }
    if (wanted > maxLeaves) {
      throw new ChainSourceError({
        kind: 'too-many-leaves',
        leaves: wanted.toString(),
      });
    }
    const lo = await oldestStateBlock();
    const nLo = await nextAt(lo);
    if (nLo > after + 1n) {
      throw new ChainSourceError({
        kind: 'history-pruned',
        oldestStateBlock: lo,
        missingLeaves: (nLo - after - 1n).toString(),
      });
    }
    if (lo < finalized.number) {
      await explore(lo, finalized.number, nLo, nextF, after, signal);
    }
    const toRead = [...growth]
      .filter((b) => !blocksRead.has(b))
      .sort((a, b) => a - b);
    await Promise.all(toRead.map((b) => readBlock(b)));
    signal?.throwIfAborted();
    coveredAfter = after;
  };

  /** The leg's bare bytes: at the finalized block, its parent block, or its creation event. */
  const legBytesOf = async (u: IndexedUpdate): Promise<string | null> => {
    const leg = u.leg!;
    const atF = await read(() =>
      node.settlementLeg(finalized.hash, leg.settlementId, leg.legId),
    );
    if (atF) return atF;
    if (u.block > 0) {
      try {
        const parent = await hashOf(u.block - 1);
        const atParent = await read(() =>
          node.settlementLeg(parent, leg.settlementId, leg.legId),
        );
        if (atParent) return atParent;
      } catch (err) {
        if (!isDiscardedStateError(err)) throw err;
      }
    }
    return created.get(u.block)?.get(leg.settlementId)?.[leg.legId] ?? null;
  };

  return {
    name: 'chain',
    get readsUsed() {
      return totalReads;
    },
    lookup: async (nullifiers, { afterLeafIndex, signal }) => {
      lookupReads = 0;
      await ensureIndex(afterLeafIndex, signal);
      const out = new Map<string, IndexedUpdate>();
      for (const n of nullifiers) {
        const u = byNullifier.get(n.toLowerCase());
        if (!u || BigInt(u.leafIndex) <= afterLeafIndex) continue;
        if (
          u.leg &&
          u.leg.encryptedData === '' &&
          !AMOUNTLESS_KINDS.has(u.kind)
        ) {
          signal?.throwIfAborted();
          const bytes = await legBytesOf(u);
          if (bytes) u.leg.encryptedData = bytes;
        }
        out.set(u.nullifier, { ...u, leg: u.leg ? { ...u.leg } : null });
      }
      return out;
    },
  };
}
