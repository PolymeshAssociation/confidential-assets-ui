/**
 * The observer view's rows and cells, as plain values. Pure and tested.
 *
 * A leg has two columns: the public one, which depends only on what the chain (or the indexer)
 * stores, and the contents (asset, amount, sender, receiver). In observer mode every content
 * cell is "Encrypted"; in key mode the same cells fill with what the key decrypted. The public
 * column is built from the leg alone, so switching modes can't change it.
 */

import type { ScanOutcome } from '@/services/confidential/scanPage';
import type {
  IndexedSettlement,
  IndexedSettlementRow,
} from '@/services/indexer';
import type {
  SettlementDetailsChainData,
  SettlementRole,
} from '@/types/settlement';
import { formatBlock, formatCount } from '@/utils/formatText';
import { hexByteLength } from '@/utils/hex';
import { OBSERVER_COPY, decryptedWith, readReason } from './observerCopy';

export type ViewMode = 'public' | 'key';

/** One leg as anyone can read it. */
export interface ObserverLeg {
  legId: number;
  /** The encrypted leg: bare payload hex. */
  encryptedHex: string;
  byteLength: number;
  /** `null` when the source doesn't say. */
  mediatorCount: number | null;
  /** Affirmation statuses; `null` when the source has none for that side. */
  sender: string | null;
  receiver: string | null;
  mediators: { index: number; status: string }[];
}

/** Where a transfer's data came from. */
export type ObserverSource = 'chain' | 'indexer' | 'pruned';

export interface ObserverSettlement {
  settlementId: string;
  status: string;
  memo: string | null;
  legCount: number;
  source: ObserverSource;
  /** The indexer's block, for data from the indexer. */
  indexerBlock: number | null;
  legs: ObserverLeg[];
}

/** From the chain (`querySettlementDetails`): the legs the chain still stores. */
export function fromChainDetails(
  details: SettlementDetailsChainData,
): ObserverSettlement {
  const legs = details.legIds.map((legId): ObserverLeg => {
    const hex = details.encryptedLegs.get(legId) ?? '0x';
    const aff = details.legAffirmations.get(legId);
    const mediators = aff
      ? [...aff.mediators.entries()]
          .sort(([a], [b]) => a - b)
          .map(([index, status]) => ({ index, status }))
      : [];
    return {
      legId,
      encryptedHex: hex,
      byteLength: hexByteLength(hex),
      mediatorCount: aff ? mediators.length : null,
      sender: aff?.sender ?? null,
      receiver: aff?.receiver ?? null,
      mediators,
    };
  });
  return {
    settlementId: details.settlementId,
    status: details.status,
    memo: details.memo ?? null,
    legCount: legs.length,
    source: 'chain',
    indexerBlock: null,
    legs,
  };
}

/**
 * From the indexer, for a transfer the chain has pruned. A side with no affirmation row has
 * `null`. The mediator count is the number of mediators with a row: for a finished transfer
 * every mediator affirmed, so it is exact there.
 */
export function fromIndexerSettlement(
  s: IndexedSettlement,
  indexerBlock: number | null,
): ObserverSettlement {
  return {
    settlementId: s.settlementId,
    status: s.status,
    memo: s.memo,
    legCount: s.legCount,
    source: 'indexer',
    indexerBlock,
    legs: s.legs.map((leg): ObserverLeg => {
      const side = (party: 'Sender' | 'Receiver') =>
        leg.affirmations.find((a) => a.party === party)?.status ?? null;
      const mediators = leg.affirmations
        .filter((a) => a.party === 'Mediator')
        .map((a) => ({ index: a.keyIndex ?? 0, status: a.status }))
        .sort((a, b) => a.index - b.index);
      return {
        legId: leg.legId,
        encryptedHex: leg.encryptedData,
        byteLength: hexByteLength(leg.encryptedData),
        mediatorCount: mediators.length,
        sender: side('Sender'),
        receiver: side('Receiver'),
        mediators,
      };
    }),
  };
}

/** A transfer the chain pruned, with no indexer to serve its legs. */
export function prunedWithoutIndexer(
  settlementId: string,
  status: string,
): ObserverSettlement {
  return {
    settlementId,
    status,
    memo: null,
    legCount: 0,
    source: 'pruned',
    indexerBlock: null,
    legs: [],
  };
}

/** A settlement status, with "(indexer, block n)" for data from the indexer. */
export function statusLabel(s: ObserverSettlement): string {
  return s.source === 'indexer' && s.indexerBlock !== null
    ? `${s.status} (indexer, block ${formatBlock(s.indexerBlock)})`
    : s.status;
}

// ---------------------------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------------------------

export interface PublicCell {
  label: string;
  value: string;
  /** The value is the leg's hex: shown truncated, with a copy button. */
  hex?: boolean;
}

/** The public column of a leg. Depends on the leg only. */
export function publicCells(leg: ObserverLeg): PublicCell[] {
  const cells: PublicCell[] = [
    { label: 'Encrypted leg', value: leg.encryptedHex, hex: true },
    {
      label: 'Size',
      value: `${formatCount(leg.byteLength)} bytes`,
    },
    {
      label: 'Mediators',
      value: leg.mediatorCount === null ? '–' : String(leg.mediatorCount),
    },
    { label: 'Sender', value: leg.sender ?? '–' },
    { label: 'Receiver', value: leg.receiver ?? '–' },
  ];
  for (const m of leg.mediators) {
    cells.push({ label: `Mediator ${m.index}`, value: m.status });
  }
  return cells;
}

export type ReadRole = 'sender' | 'receiver' | 'auditor' | 'mediator';

/** What a key made of a leg. Plain values only: amounts are display strings. */
export type LegReading =
  | { kind: 'reading' }
  | {
      kind: 'decrypted';
      role: ReadRole;
      /** e.g. "Demo Bond (DBOND) · ID 3" */
      asset: string;
      /** e.g. "125.00 DBOND" */
      amount: string;
      /** Encryption keys (hex), or `null` when the leg hides that side from this key. */
      sender: string | null;
      receiver: string | null;
    }
  | { kind: 'unreadable' }
  | { kind: 'failed'; message: string };

export interface ContentCell {
  label: 'Asset' | 'Amount' | 'Sender' | 'Receiver';
  /** `null`: shown as the "Encrypted" chip. */
  value: string | null;
  /** The value is a key (hex). */
  hex?: boolean;
}

export interface LegContents {
  cells: ContentCell[];
  /** The line under the cells: why this key can (or can't) read the leg. */
  note: string | null;
  /** A party key can open the leg in Transfers. */
  party: boolean;
}

const CONTENT_LABELS: ContentCell['label'][] = [
  'Asset',
  'Amount',
  'Sender',
  'Receiver',
];

const encrypted = (): ContentCell[] =>
  CONTENT_LABELS.map((label) => ({ label, value: null }));

/**
 * The contents column. In observer mode, or before a key has read the leg, every cell is
 * "Encrypted".
 */
export function contentCells(
  mode: ViewMode,
  reading: LegReading | undefined,
  alias: string | null,
): LegContents {
  if (mode === 'public' || !reading || reading.kind === 'reading') {
    return { cells: encrypted(), note: null, party: false };
  }
  if (reading.kind === 'unreadable') {
    return { cells: encrypted(), note: OBSERVER_COPY.unreadable, party: false };
  }
  if (reading.kind === 'failed') {
    return {
      cells: encrypted(),
      note: `This key could not read this leg: ${reading.message}`,
      party: false,
    };
  }
  const why = readReason(reading.role);
  const lead = decryptedWith(alias ?? 'this key');
  return {
    cells: [
      { label: 'Asset', value: reading.asset },
      { label: 'Amount', value: reading.amount },
      {
        label: 'Sender',
        value: reading.sender ?? 'Hidden from this key',
        hex: reading.sender !== null,
      },
      {
        label: 'Receiver',
        value: reading.receiver ?? 'Hidden from this key',
        hex: reading.receiver !== null,
      },
    ],
    note: why ? `${lead} ${why}` : lead,
    party: reading.role === 'sender' || reading.role === 'receiver',
  };
}

// ---------------------------------------------------------------------------------------------
// List rows
// ---------------------------------------------------------------------------------------------

export interface ObserverRow {
  settlementId: string;
  status: string;
  legCount: number;
  memo: string | null;
  block: number;
  atMs: number;
  /** The row's block is above the chain's finalized head. */
  notFinal: boolean;
}

/** A list row from the indexer; `finalized` is the chain's finalized block, if known. */
export function rowView(
  row: IndexedSettlementRow,
  finalized: number | null,
): ObserverRow {
  return {
    settlementId: row.settlementId,
    status: row.status,
    legCount: row.legCount,
    memo: row.memo,
    block: row.createdBlock,
    atMs: row.createdAtMs,
    notFinal: finalized !== null && row.createdBlock > finalized,
  };
}

// ---------------------------------------------------------------------------------------------
// Key mode
// ---------------------------------------------------------------------------------------------

/** The legs of a list page, in the order they go to one `scanLegs` call. */
export function pageLegs(
  rows: readonly IndexedSettlementRow[],
): { settlementId: string; legId: number; encryptedData: string }[] {
  return rows.flatMap((r) =>
    r.legs.map((leg) => ({ settlementId: r.settlementId, ...leg })),
  );
}

/** The selected key's roles per transfer of the page, from `scanLegs`. */
export function rolesByTransfer(
  legs: readonly { settlementId: string }[],
  results: readonly ScanOutcome[],
): Map<string, SettlementRole[]> {
  const out = new Map<string, SettlementRole[]>();
  results.forEach((result, i) => {
    const leg = legs[i];
    if (!leg || !result.ok) return;
    const roles = out.get(leg.settlementId) ?? [];
    const add = (r: SettlementRole) => {
      if (!roles.includes(r)) roles.push(r);
    };
    if (result.role === 'Sender') add('sender');
    if (result.role === 'Receiver') add('receiver');
    if (result.mediatorIndex !== undefined) add('mediator');
    if (roles.length > 0) out.set(leg.settlementId, roles);
  });
  return out;
}

/** The role a decryption read the leg as: a party's own side first. */
export function readRoleOf(roles: readonly string[]): ReadRole {
  for (const r of ['sender', 'receiver', 'mediator', 'auditor'] as const) {
    if (roles.includes(r)) return r;
  }
  return 'auditor';
}

/** "Demo Bond (DBOND) · ID 3", or "Asset 3" when its details are unknown. */
export function assetLabel(
  assetId: string,
  details: { name: string; symbol: string } | null,
): string {
  if (!details) return `Asset ${assetId}`;
  const name = details.name || '(no name)';
  return details.symbol
    ? `${name} (${details.symbol}) · ID ${assetId}`
    : `${name} · ID ${assetId}`;
}
