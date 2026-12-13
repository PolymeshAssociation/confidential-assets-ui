/**
 * One scan of the auditor and mediator console, with the unlocked key (`docs/WORKFLOWS.md`,
 * "Auditor and mediator console").
 *
 * 1. Bounds: the finalized head is read first, then `nextAssetId` at that hash (`maxAssetId`);
 *    `maxAmount` is the key's setting.
 * 2. Discover: the indexer's open legs after the stored cursor (`indexerLegPages`), or, without
 *    an indexer, every leg chain storage holds at the finalized head (`chainLegPages`, bounded).
 *    The source is asked for every leg; which ones the key reads is decided in the worker
 *    (`scanKeyHolderLegs`).
 * 3. Confirm: the matched legs, and the stored ones from earlier scans, are read again from the
 *    node by ID at one block (`confirmOpenLegs`). A leg the chain no longer holds is finalized
 *    and dropped. A leg whose chain bytes differ from the scanned ones, and a stored leg (whose
 *    bytes are not kept), is decrypted from the chain's bytes.
 * 4. Store: the cursor (indexer only) and which legs matched, with role and index; never amounts,
 *    asset IDs, parties or bytes (`oversightStorage.ts`).
 *
 * The decrypted values are returned to the caller, which keeps them in memory only.
 */

import type { IndexerClient } from '@/services/indexer';
import {
  FINISHED_SETTLEMENT_STATUSES,
  OPEN_SETTLEMENT_STATUSES,
} from '@/services/indexer';
import { scanResumePoint } from '@/services/storage/inboxStorage';
import type {
  StoredOversightLeg,
  StoredOversightScan,
} from '@/services/storage/oversightStorage';
import {
  loadOversightScan,
  saveOversightScan,
} from '@/services/storage/oversightStorage';
import type { KeyHolderRole, LegParty } from '@/types/roles';
import type { ApiPromise } from '@polkadot/api';
import { compactStripLength, u8aToHex } from '@polkadot/util';
import type { BalanceLike } from '@polymesh/dart-wasm';
import { CHAIN_LEG_SCAN_MAX, chainLegPages } from './chainLegScan';
import type { DartApi, DecryptedLegValues } from './dartApi';
import { assertWorkerHolds } from './dartApi';
import { readFinalizedBlock } from './finalizedBlock';
import { queryMaxAssetId } from './keyHolderAssets';
import type { LegConfirmation } from './keyHolderConfirm';
import { confirmOpenLegs } from './keyHolderConfirm';
import type { KeyHolderMatch } from './keyHolderScan';
import { KEY_HOLDER_CHUNK, matchOf, scanKeyHolderLegs } from './keyHolderScan';
import type { ScanProgress } from './legChunks';
import { assertSameLength, forEachLegChunk, legListPages } from './legChunks';
import type { LegPages } from './legSource';
import { indexerLegPages } from './legSource';
import { legKey } from './settlement/legKey';

export type OversightSource = 'indexer' | 'chain';

/** What the chain holds for a leg (public). */
export interface OversightChainView {
  onChain: boolean;
  /** The chain's encrypted leg, `0x` hex of its SCALE bytes. */
  encryptedHex?: string;
  /** The encrypted leg's size in bytes, without the SCALE length prefix. */
  byteLength?: number;
  settlementStatus?: string;
  /** This key's mediator status (mediators only). */
  mediatorStatus?: string;
}

/** One open leg the key reads. `values` only for `read: 'yes'`: in memory only. */
export interface OversightLeg {
  settlementId: string;
  legId: number;
  role: KeyHolderRole;
  roleIndex?: number;
  read: 'yes' | 'over-limit';
  values?: DecryptedLegValues;
  partyRole?: LegParty;
  chain: OversightChainView;
  /** The indexer's copy differed from the chain's: the row shows the chain's. */
  fromChainCopy: boolean;
  /** Indexer details, when the indexer listed the leg in this scan. */
  indexed?: {
    createdAtMs?: number;
    createdBlock?: number;
    final: boolean;
    memo: string | null;
    legCount: number;
  };
}

export interface OversightScanResult {
  source: OversightSource;
  legs: OversightLeg[];
  scanned: number;
  unreadable: number;
  /** False when the chain source stopped at its bound. */
  complete: boolean;
  /** The source's bound (chain only). */
  max?: number;
  /** The block the legs were confirmed at. */
  confirmedAt: string;
  maxAmount: BalanceLike | null;
  maxAssetId: number | null;
  /** The legs scanned in this run were only those after the stored cursor. */
  resumed: boolean;
  stored: StoredOversightScan;
}

/** The encrypted leg's own size: its SCALE bytes without the length prefix (as the leg's chain record shows it). */
function payloadLength(scale: Uint8Array): number {
  try {
    return compactStripLength(scale)[1].length;
  } catch {
    return scale.length;
  }
}

function chainView(c: LegConfirmation): OversightChainView {
  return {
    onChain: c.onChain,
    ...(c.chainBytes
      ? {
          encryptedHex: u8aToHex(c.chainBytes),
          byteLength: payloadLength(c.chainBytes),
        }
      : {}),
    ...(c.settlementStatus !== undefined
      ? { settlementStatus: c.settlementStatus }
      : {}),
    ...(c.mediatorStatus !== undefined
      ? { mediatorStatus: c.mediatorStatus }
      : {}),
  };
}

/** Decrypts legs from their chain bytes, in chunks; one result (or `null`) per leg. */
async function readChainCopies(
  dart: Pick<DartApi, 'readLegsAsKeyHolder'>,
  legs: { settlementId: string; legId: number; bytes: Uint8Array }[],
  bounds: { maxAmount: BalanceLike | null; maxAssetId: number | null },
  signal?: AbortSignal,
): Promise<(KeyHolderMatch | null)[]> {
  const out: (KeyHolderMatch | null)[] = [];
  await forEachLegChunk({
    pages: legListPages(legs.map((l) => ({ ...l, final: true }))),
    chunkSize: KEY_HOLDER_CHUNK,
    signal,
    onChunk: async (chunk) => {
      const { results } = await dart.readLegsAsKeyHolder({
        legs: chunk.map((l) => l.bytes),
        ...bounds,
      });
      assertSameLength(results, chunk);
      results.forEach((r, i) => out.push(matchOf(chunk[i], r)));
      return { unreadable: 0, found: 0 };
    },
  });
  return out;
}

/**
 * One console scan with the unlocked key, saved to the device's oversight record.
 * @throws Error when the worker holds another key than `accountPublicKey`
 */
export async function runOversightScan(params: {
  polkadotApi: ApiPromise;
  /** The indexer, when its status is `ready`; `null` scans chain storage. */
  client: IndexerClient | null;
  lastProcessedHeight?: number;
  dart: Pick<DartApi, 'readLegsAsKeyHolder' | 'publicKeys'>;
  genesisHash: string;
  accountPublicKey: string;
  maxAmount: BalanceLike | null;
  chainMax?: number;
  onProgress?: (p: ScanProgress) => void;
  signal?: AbortSignal;
}): Promise<OversightScanResult> {
  const {
    polkadotApi,
    client,
    dart,
    genesisHash,
    accountPublicKey,
    maxAmount,
    chainMax = CHAIN_LEG_SCAN_MAX,
    onProgress,
    signal,
  } = params;
  await assertWorkerHolds(
    dart,
    accountPublicKey,
    'Another key was selected: the scan stopped.',
  );
  // Finalized head first, then nextAssetId at it: every leg at or below it is within the bound.
  const finalized = await readFinalizedBlock(polkadotApi);
  const maxAssetId = await queryMaxAssetId(polkadotApi, finalized.hash);
  const previous = loadOversightScan(genesisHash, accountPublicKey);
  const source: OversightSource = client ? 'indexer' : 'chain';
  const resume =
    client && params.lastProcessedHeight !== undefined
      ? scanResumePoint({
          stored: previous,
          lastProcessedHeight: params.lastProcessedHeight,
        })
      : undefined;
  const pages: LegPages = client
    ? indexerLegPages(client, {
        statuses: OPEN_SETTLEMENT_STATUSES,
        afterEventId: resume,
        finalizedNumber: finalized.number,
        signal,
      })
    : chainLegPages(polkadotApi, { at: finalized.hash, max: chainMax, signal });
  const scan = await scanKeyHolderLegs({
    pages,
    dart,
    bounds: { maxAmount, maxAssetId },
    rereadMaxAssetId: () => queryMaxAssetId(polkadotApi),
    onProgress,
    signal,
  });

  // Matched now, then the earlier scans' legs not seen this time.
  const matched = new Map(scan.matched.map((m) => [legKey(m.leg), m]));
  const storedOnly: StoredOversightLeg[] = (previous?.legs ?? []).filter(
    (l) => !matched.has(legKey(l)),
  );
  const candidates = [
    ...scan.matched.map((m) => ({
      settlementId: m.leg.settlementId,
      legId: m.leg.legId,
      bytes: m.leg.bytes,
      ...(m.role === 'mediator' && m.roleIndex !== undefined
        ? { mediatorIndex: m.roleIndex }
        : {}),
    })),
    ...storedOnly.map((l) => ({
      settlementId: l.settlementId,
      legId: l.legId,
      ...(l.role === 'mediator' && l.roleIndex !== undefined
        ? { mediatorIndex: l.roleIndex }
        : {}),
    })),
  ];
  // One block for every confirmation: the best head, so that a leg above the finalized one is
  // not taken for a finished one.
  const best = (await polkadotApi.rpc.chain.getBlockHash()).toHex();
  const { confirmations } = await confirmOpenLegs(
    polkadotApi,
    candidates,
    best,
  );

  // Legs to decrypt from the chain's bytes: differing copies and stored ones.
  const reread: {
    index: number;
    settlementId: string;
    legId: number;
    bytes: Uint8Array;
  }[] = [];
  candidates.forEach((c, index) => {
    const conf = confirmations[index];
    if (conf.onChain && !conf.bytesEqual && conf.chainBytes) {
      reread.push({
        index,
        settlementId: c.settlementId,
        legId: c.legId,
        bytes: conf.chainBytes,
      });
    }
  });
  const rereadResults = await readChainCopies(
    dart,
    reread,
    { maxAmount, maxAssetId: scan.bounds.maxAssetId },
    signal,
  );
  const fromChain = new Map(reread.map((r, i) => [r.index, rereadResults[i]]));

  const legs: OversightLeg[] = [];
  candidates.forEach((c, index) => {
    const conf = confirmations[index];
    if (!conf.onChain) return; // finalized: the chain no longer holds it
    const scanned = matched.get(legKey(c));
    const match = fromChain.has(index) ? fromChain.get(index)! : scanned;
    if (!match) return; // the chain's copy is not this key's
    legs.push({
      settlementId: c.settlementId,
      legId: c.legId,
      role: match.role,
      ...(match.roleIndex !== undefined ? { roleIndex: match.roleIndex } : {}),
      read: match.read,
      ...(match.values ? { values: match.values } : {}),
      ...(match.partyRole ? { partyRole: match.partyRole } : {}),
      chain: chainView(conf),
      fromChainCopy: fromChain.has(index) && scanned !== undefined,
      ...(scanned?.leg.settlement
        ? {
            indexed: {
              createdAtMs: scanned.leg.createdAtMs,
              createdBlock: scanned.leg.createdBlock,
              final: scanned.leg.final,
              memo: scanned.leg.settlement.memo,
              legCount: scanned.leg.settlement.legCount,
            },
          }
        : {}),
    });
  });

  const stored: StoredOversightScan = {
    version: 1,
    cursor: client
      ? (scan.cursor ?? resume ?? null)
      : (previous?.cursor ?? null),
    scannedAt: Date.now(),
    legs: legs.map((l) => ({
      settlementId: l.settlementId,
      legId: l.legId,
      role: l.role,
      ...(l.roleIndex !== undefined ? { roleIndex: l.roleIndex } : {}),
    })),
  };
  if (!signal?.aborted)
    saveOversightScan(genesisHash, accountPublicKey, stored);

  return {
    source,
    legs,
    scanned: scan.scanned,
    unreadable: scan.unreadable,
    complete: scan.complete,
    ...(source === 'chain' ? { max: chainMax } : {}),
    confirmedAt: best,
    maxAmount,
    maxAssetId: scan.bounds.maxAssetId,
    resumed: resume !== undefined,
    stored,
  };
}

/**
 * Re-reads one leg from the chain (after a decision, or to read it without a limit): its
 * confirmation at the best head and, with `decrypt`, its values from the chain's bytes.
 * `null` when the chain no longer holds the leg.
 */
export async function rereadOversightLeg(params: {
  polkadotApi: ApiPromise;
  dart?: Pick<DartApi, 'readLegsAsKeyHolder'>;
  leg: OversightLeg;
  bounds?: { maxAmount: BalanceLike | null; maxAssetId: number | null };
}): Promise<OversightLeg | null> {
  const { polkadotApi, dart, leg, bounds } = params;
  const { confirmations } = await confirmOpenLegs(
    polkadotApi,
    [
      {
        settlementId: leg.settlementId,
        legId: leg.legId,
        ...(leg.role === 'mediator' && leg.roleIndex !== undefined
          ? { mediatorIndex: leg.roleIndex }
          : {}),
      },
    ],
    (await polkadotApi.rpc.chain.getBlockHash()).toHex(),
  );
  const conf = confirmations[0];
  if (!conf.onChain) return null;
  let next: OversightLeg = { ...leg, chain: chainView(conf) };
  if (dart && bounds && conf.chainBytes) {
    const [match] = await readChainCopies(
      dart,
      [
        {
          settlementId: leg.settlementId,
          legId: leg.legId,
          bytes: conf.chainBytes,
        },
      ],
      bounds,
    );
    if (match) {
      next = {
        ...next,
        role: match.role,
        read: match.read,
        ...(match.roleIndex !== undefined
          ? { roleIndex: match.roleIndex }
          : {}),
      };
      if (match.values) next.values = match.values;
      else delete next.values;
    }
  }
  return next;
}

/**
 * Re-reads the chain state of several legs at one block (after a decision: every shown leg of
 * the transfer). The values already read stay; only what the chain holds is renewed. One result
 * per leg, `null` when the chain no longer holds it.
 */
export async function refreshOversightLegs(params: {
  polkadotApi: ApiPromise;
  legs: readonly OversightLeg[];
}): Promise<(OversightLeg | null)[]> {
  const { polkadotApi, legs } = params;
  if (legs.length === 0) return [];
  const { confirmations } = await confirmOpenLegs(
    polkadotApi,
    legs.map((leg) => ({
      settlementId: leg.settlementId,
      legId: leg.legId,
      ...(leg.role === 'mediator' && leg.roleIndex !== undefined
        ? { mediatorIndex: leg.roleIndex }
        : {}),
    })),
    (await polkadotApi.rpc.chain.getBlockHash()).toHex(),
  );
  return legs.map((leg, i) =>
    confirmations[i].onChain
      ? { ...leg, chain: chainView(confirmations[i]) }
      : null,
  );
}

/** Finished legs one run reads at most: "Scan more" continues after the last. */
export const FINISHED_SCAN_MAX = 5_000;

/** A finished leg the key reads, from the indexer's copy: not checkable against the chain. */
export interface FinishedLeg {
  settlementId: string;
  legId: number;
  role: KeyHolderRole;
  roleIndex?: number;
  read: 'yes' | 'over-limit';
  values?: DecryptedLegValues;
  partyRole?: LegParty;
  /** The indexer's encrypted leg, as SCALE bytes in `0x` hex (to read it without a limit). */
  encryptedHex: string;
  byteLength: number;
  createdAtMs?: number;
  memo: string | null;
  legCount: number;
}

export interface FinishedScanResult {
  legs: FinishedLeg[];
  scanned: number;
  unreadable: number;
  complete: boolean;
  /** Continue after this leg event. */
  lastEventId?: string;
}

/**
 * One run over the indexer's finished legs (`FINISHED_SETTLEMENT_STATUSES`), from the oldest
 * or after `afterEventId`, up to `max`. The indexer is asked for every finished leg, not for
 * this key's; nothing is stored on the device.
 */
export async function runFinishedScan(params: {
  client: IndexerClient;
  polkadotApi: ApiPromise;
  dart: Pick<DartApi, 'readLegsAsKeyHolder' | 'publicKeys'>;
  accountPublicKey: string;
  maxAmount: BalanceLike | null;
  afterEventId?: string;
  max?: number;
  onProgress?: (p: ScanProgress) => void;
  signal?: AbortSignal;
}): Promise<FinishedScanResult> {
  const { client, polkadotApi, dart, accountPublicKey, maxAmount, signal } =
    params;
  await assertWorkerHolds(
    dart,
    accountPublicKey,
    'Another key was selected: the scan stopped.',
  );
  const finalized = await readFinalizedBlock(polkadotApi);
  const maxAssetId = await queryMaxAssetId(polkadotApi, finalized.hash);
  const scan = await scanKeyHolderLegs({
    pages: indexerLegPages(client, {
      statuses: FINISHED_SETTLEMENT_STATUSES,
      afterEventId: params.afterEventId,
      finalizedNumber: finalized.number,
      max: params.max ?? FINISHED_SCAN_MAX,
      signal,
    }),
    dart,
    bounds: { maxAmount, maxAssetId },
    rereadMaxAssetId: () => queryMaxAssetId(polkadotApi),
    onProgress: params.onProgress,
    signal,
  });
  return {
    legs: scan.matched.map((m) => ({
      settlementId: m.leg.settlementId,
      legId: m.leg.legId,
      role: m.role,
      ...(m.roleIndex !== undefined ? { roleIndex: m.roleIndex } : {}),
      read: m.read,
      ...(m.values ? { values: m.values } : {}),
      ...(m.partyRole ? { partyRole: m.partyRole } : {}),
      encryptedHex: u8aToHex(m.leg.bytes),
      byteLength: payloadLength(m.leg.bytes),
      ...(m.leg.createdAtMs !== undefined
        ? { createdAtMs: m.leg.createdAtMs }
        : {}),
      memo: m.leg.settlement?.memo ?? null,
      legCount: m.leg.settlement?.legCount ?? 0,
    })),
    scanned: scan.scanned,
    unreadable: scan.unreadable,
    complete: scan.complete,
    ...(scan.lastEventId !== undefined
      ? { lastEventId: scan.lastEventId }
      : {}),
  };
}
