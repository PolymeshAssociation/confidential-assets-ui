/**
 * The rows of My transfers: the stored transfers with what the page loaded from the chain and
 * what the transfer scan says they need, filtered and sorted. The table and the cards render
 * the same rows.
 */

import type {
  SettlementChainData,
  SettlementRecord,
  SettlementRole,
  SettlementStatus,
} from '@/types/settlement';
import { directed, type SortDirection } from '@/utils/sort';
import {
  needsActionFor,
  type NeedsAction,
  type ScanLegView,
} from './transferScanView';

export type TransferSortField = 'date' | 'status' | 'legs' | 'roles';

export interface TransferRowView {
  settlement: SettlementRecord;
  /** Status, legs and affirmations, once loaded from the chain. */
  chainData?: SettlementChainData;
  /** The chain data is loading. */
  loading: boolean;
  /** The first action this account owes on the transfer, from the scan's legs. */
  needsAction?: NeedsAction;
}

export interface TransferFilters {
  /** Keep transfers where the account has any of these roles; empty keeps all. */
  roles: readonly SettlementRole[];
  /** Keep transfers whose loaded chain status is one of these; empty keeps all. */
  statuses: readonly SettlementStatus[];
  /** Keep only transfers that need an action. */
  needsActionOnly: boolean;
}

export const NO_TRANSFER_FILTERS: TransferFilters = {
  roles: [],
  statuses: [],
  needsActionOnly: false,
};

/** The action each transfer asks of this account, for the legs the transfer scan found. */
export function needsActionBySettlement(
  found: readonly ScanLegView[],
  chainData: ReadonlyMap<string, SettlementChainData>,
): Map<string, NeedsAction> {
  const legsBySettlement = new Map<string, ScanLegView[]>();
  for (const leg of found) {
    const list = legsBySettlement.get(leg.settlementId) ?? [];
    list.push(leg);
    legsBySettlement.set(leg.settlementId, list);
  }
  const out = new Map<string, NeedsAction>();
  for (const [settlementId, legs] of legsBySettlement) {
    const action = needsActionFor(legs, chainData.get(settlementId));
    if (action) out.set(settlementId, action);
  }
  return out;
}

/**
 * The rows to show. A status filter drops transfers whose status hasn't loaded. Sorting by
 * status puts an unloaded one under "Unknown"; by legs, it counts as 0.
 */
export function buildTransferRows(
  {
    settlements,
    chainData,
    loading,
    needsAction,
  }: {
    settlements: readonly SettlementRecord[];
    chainData: ReadonlyMap<string, SettlementChainData>;
    loading: ReadonlySet<string>;
    needsAction: ReadonlyMap<string, NeedsAction>;
  },
  filters: TransferFilters,
  sort: { field: TransferSortField; direction: SortDirection },
): TransferRowView[] {
  const rows = settlements
    .filter(
      (s) =>
        filters.roles.length === 0 ||
        s.roles.some((role) => filters.roles.includes(role)),
    )
    .filter((s) => {
      if (filters.statuses.length === 0) return true;
      const data = chainData.get(s.settlementId);
      return (
        !!data && (filters.statuses as readonly string[]).includes(data.status)
      );
    })
    .filter((s) => !filters.needsActionOnly || needsAction.has(s.settlementId))
    .map(
      (settlement): TransferRowView => ({
        settlement,
        chainData: chainData.get(settlement.settlementId),
        loading: loading.has(settlement.settlementId),
        needsAction: needsAction.get(settlement.settlementId),
      }),
    );

  const compare = (a: TransferRowView, b: TransferRowView): number => {
    switch (sort.field) {
      case 'date':
        return a.settlement.createdAt - b.settlement.createdAt;
      case 'status':
        return (a.chainData?.status || 'Unknown').localeCompare(
          b.chainData?.status || 'Unknown',
        );
      case 'legs':
        return (a.chainData?.legCount || 0) - (b.chainData?.legCount || 0);
      case 'roles':
        return a.settlement.roles
          .join(',')
          .localeCompare(b.settlement.roles.join(','));
    }
  };
  return rows.sort((a, b) => directed(compare(a, b), sort.direction));
}

/** The number of role and status filters set (the needs-action chip is not counted). */
export function transferFilterCount(filters: TransferFilters): number {
  return filters.roles.length + filters.statuses.length;
}
