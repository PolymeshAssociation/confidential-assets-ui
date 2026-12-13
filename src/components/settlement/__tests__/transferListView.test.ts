import type { SettlementChainData, SettlementRecord } from '@/types/settlement';
import { describe, expect, it } from 'vitest';
import {
  NO_TRANSFER_FILTERS,
  buildTransferRows,
  needsActionBySettlement,
  transferFilterCount,
  type TransferFilters,
  type TransferSortField,
} from '../transferListView';
import type { NeedsAction, ScanLegView } from '../transferScanView';

const id = (n: number) => '0x' + n.toString(16).padStart(2, '0').repeat(32);

const record = (
  n: number,
  roles: SettlementRecord['roles'],
  createdAt: number,
  extra: Partial<SettlementRecord> = {},
): SettlementRecord => ({
  version: 1,
  settlementId: id(n),
  accountPublicKey: '0xacc',
  genesisHash: '0xgen',
  roles,
  createdAt,
  ...extra,
});

const chain = (
  status: string,
  legCount: number,
  sender: 'Pending' | 'Affirmed' = 'Pending',
  receiver: 'Pending' | 'Affirmed' = 'Pending',
): SettlementChainData => ({
  status,
  pendingAffirmations: 0,
  pendingFinalizations: 0,
  legCount,
  legAffirmations: new Map([[0, { sender, receiver, mediators: new Map() }]]),
});

// Four transfers: 1 sender/Pending/2 legs, 2 receiver/Executed/1 leg, 3 mediator (status not
// loaded, loading), 4 sender+auditor with an unknown outcome (nothing on chain).
const A = record(1, ['sender'], 300);
const B = record(2, ['receiver'], 100);
const C = record(3, ['mediator'], 200);
const D = record(4, ['auditor', 'sender'], 400, { outcomeUnknown: true });
const settlements = [A, B, C, D];
const chainData = new Map([
  [A.settlementId, chain('Pending', 2)],
  [B.settlementId, chain('Executed', 1)],
]);
const claim: NeedsAction = { action: 'claim', label: 'Claim', source: 'chain' };
const needsAction = new Map([[B.settlementId, claim]]);
const loading = new Set([C.settlementId]);

const rows = (
  filters: Partial<TransferFilters> = {},
  field: TransferSortField = 'date',
  direction: 'asc' | 'desc' = 'desc',
) =>
  buildTransferRows(
    { settlements, chainData, loading, needsAction },
    { ...NO_TRANSFER_FILTERS, ...filters },
    { field, direction },
  );
const ids = (list: ReturnType<typeof rows>) =>
  list.map((r) => r.settlement.settlementId);

describe('buildTransferRows', () => {
  it('shows every transfer, newest first, with its chain data, loading flag and action', () => {
    const out = rows();
    expect(ids(out)).toEqual([D, A, C, B].map((s) => s.settlementId));
    const byId = new Map(out.map((r) => [r.settlement.settlementId, r]));
    expect(byId.get(A.settlementId)?.chainData?.status).toBe('Pending');
    expect(byId.get(C.settlementId)).toMatchObject({ loading: true });
    expect(byId.get(C.settlementId)?.chainData).toBeUndefined();
    expect(byId.get(B.settlementId)?.needsAction).toBe(claim);
    expect(byId.get(A.settlementId)?.needsAction).toBeUndefined();
  });

  it('keeps a transfer with an unknown outcome as a row without chain data', () => {
    const row = rows().find(
      (r) => r.settlement.settlementId === D.settlementId,
    );
    expect(row).toMatchObject({ loading: false, chainData: undefined });
    expect(row?.settlement.outcomeUnknown).toBe(true);
  });

  it('filters by any of the roles', () => {
    expect(ids(rows({ roles: ['sender'] }))).toEqual([
      D.settlementId,
      A.settlementId,
    ]);
    expect(ids(rows({ roles: ['receiver', 'mediator'] }))).toEqual([
      C.settlementId,
      B.settlementId,
    ]);
  });

  it('filters by status, dropping transfers whose status has not loaded', () => {
    expect(ids(rows({ statuses: ['Pending', 'Executed'] }))).toEqual([
      A.settlementId,
      B.settlementId,
    ]);
    expect(ids(rows({ statuses: ['Rejected'] }))).toEqual([]);
  });

  it('keeps only the transfers that need an action', () => {
    expect(ids(rows({ needsActionOnly: true }))).toEqual([B.settlementId]);
    expect(ids(rows({ needsActionOnly: true, roles: ['sender'] }))).toEqual([]);
  });

  it('sorts by date both ways', () => {
    expect(ids(rows({}, 'date', 'asc'))).toEqual(
      [B, C, A, D].map((s) => s.settlementId),
    );
  });

  it('sorts by status, an unloaded one as "Unknown"', () => {
    expect(ids(rows({}, 'status', 'asc'))).toEqual(
      // Executed, Pending, then the two Unknown in their stored order.
      [B, A, C, D].map((s) => s.settlementId),
    );
  });

  it('sorts by leg count, an unloaded one as 0', () => {
    expect(ids(rows({}, 'legs', 'desc'))).toEqual(
      [A, B, C, D].map((s) => s.settlementId),
    );
  });

  it('sorts by the roles joined in order', () => {
    // "auditor,sender" < "mediator" < "receiver" < "sender"
    expect(ids(rows({}, 'roles', 'asc'))).toEqual(
      [D, C, B, A].map((s) => s.settlementId),
    );
  });
});

describe('needsActionBySettlement', () => {
  const leg = (
    settlementId: string,
    legId: number,
    roles: ScanLegView['roles'],
  ): ScanLegView => ({ settlementId, legId, roles });

  it("takes each transfer's first owed action from the chain data", () => {
    const data = new Map([
      [A.settlementId, chain('Pending', 1, 'Pending', 'Affirmed')],
      [B.settlementId, chain('Pending', 1, 'Affirmed', 'Pending')],
    ]);
    const out = needsActionBySettlement(
      [
        leg(A.settlementId, 0, ['receiver']),
        leg(A.settlementId, 0, ['sender']),
        leg(B.settlementId, 0, ['sender']),
      ],
      data,
    );
    expect(out.get(A.settlementId)?.action).toBe('affirm-sender');
    // B's sender has affirmed: nothing owed.
    expect(out.has(B.settlementId)).toBe(false);
  });

  it('owes nothing for a leg whose chain data is not loaded and that has no indexer view', () => {
    expect(
      needsActionBySettlement([leg(C.settlementId, 0, ['receiver'])], new Map())
        .size,
    ).toBe(0);
  });
});

describe('transferFilterCount', () => {
  it('counts roles and statuses, not the needs-action chip', () => {
    expect(
      transferFilterCount({
        roles: ['sender'],
        statuses: ['Pending', 'Rejected'],
        needsActionOnly: true,
      }),
    ).toBe(3);
  });
});
