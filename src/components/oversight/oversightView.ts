/**
 * The console's row model: pure and tested. The public cells come from what the chain (and the
 * indexer, for dates and memo) holds, whatever the key reads; the key cells from the values
 * decrypted in the worker. A mediator's decision is offered only from the chain's state.
 */

import type { OversightLeg } from '@/services/confidential/oversightScan';
import { formatDateTime } from '@/utils/formatDate';
import { formatCount } from '@/utils/formatText';
import { roleLabel } from './oversightCopy';

export interface Cell {
  label: string;
  value: string;
  mono?: boolean;
}

/**
 * A row for "Waiting for your decision": the key mediates the leg, and the chain says the
 * transfer is `Pending` and this mediator's status is `Pending`. Never from the indexer alone.
 */
export function isDecisionRow(leg: OversightLeg): boolean {
  return (
    leg.role === 'mediator' &&
    leg.roleIndex !== undefined &&
    leg.chain.onChain &&
    leg.chain.settlementStatus === 'Pending' &&
    leg.chain.mediatorStatus === 'Pending'
  );
}

/** What the chain holds for the leg: the same whether or not the key reads it. */
export function publicCells(leg: OversightLeg): Cell[] {
  const cells: Cell[] = [
    { label: 'Transfer ID', value: leg.settlementId, mono: true },
    { label: 'Leg', value: String(leg.legId) },
    {
      label: 'Transfer status',
      value: leg.chain.settlementStatus ?? 'unknown',
    },
    {
      label: 'Encrypted leg',
      value:
        leg.chain.byteLength !== undefined
          ? `${formatCount(leg.chain.byteLength)} bytes`
          : 'not loaded',
    },
  ];
  if (leg.chain.mediatorStatus !== undefined) {
    cells.push({
      label: 'Your mediator status',
      value: leg.chain.mediatorStatus,
    });
  }
  if (leg.indexed) {
    cells.push({
      label: 'Legs in this transfer',
      value: String(leg.indexed.legCount),
    });
    cells.push({
      label: 'Memo (public)',
      value: leg.indexed.memo ? `"${leg.indexed.memo}"` : 'none',
    });
    if (leg.indexed.createdAtMs !== undefined) {
      cells.push({
        label: 'Created',
        value: formatDateTime(leg.indexed.createdAtMs),
      });
    }
  }
  return cells;
}

export interface KeyView {
  role: string;
  /** `null` for a leg over the limit. */
  assetId: number | null;
  amount: bigint | null;
  /** `null` when the leg hides the key. */
  sender: string | null;
  receiver: string | null;
  partyRole?: 'Sender' | 'Receiver';
}

/** What the key reads. */
export function keyView(leg: OversightLeg): KeyView {
  return {
    role: roleLabel(leg.role, leg.roleIndex),
    assetId: leg.values?.assetId ?? null,
    amount: leg.values?.amount ?? null,
    sender: leg.values?.sender ?? null,
    receiver: leg.values?.receiver ?? null,
    ...(leg.partyRole ? { partyRole: leg.partyRole } : {}),
  };
}

export interface AssetGroup {
  /** `null`: legs over the limit, whose asset is not read. */
  assetId: number | null;
  legs: OversightLeg[];
  count: number;
  /** The sum of the read amounts, in the smallest unit. */
  total: bigint;
}

/** Legs grouped by asset ID (ascending), the over-the-limit legs last. */
export function groupByAsset(legs: readonly OversightLeg[]): AssetGroup[] {
  const groups = new Map<number | null, AssetGroup>();
  for (const leg of legs) {
    const assetId = leg.values?.assetId ?? null;
    let g = groups.get(assetId);
    if (!g) {
      g = { assetId, legs: [], count: 0, total: 0n };
      groups.set(assetId, g);
    }
    g.legs.push(leg);
    g.count += 1;
    g.total += leg.values?.amount ?? 0n;
  }
  return [...groups.values()].sort((a, b) => {
    if (a.assetId === null) return 1;
    if (b.assetId === null) return -1;
    return a.assetId - b.assetId;
  });
}

/** The decision rows first, then the rest, each in scan order. */
export function splitDecisions(legs: readonly OversightLeg[]): {
  decisions: OversightLeg[];
  others: OversightLeg[];
} {
  return {
    decisions: legs.filter(isDecisionRow),
    others: legs.filter((l) => !isDecisionRow(l)),
  };
}
