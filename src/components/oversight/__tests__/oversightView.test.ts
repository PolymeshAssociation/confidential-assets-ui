import type { OversightLeg } from '@/services/confidential/oversightScan';
import { describe, expect, it } from 'vitest';
import {
  groupByAsset,
  isDecisionRow,
  keyView,
  publicCells,
  splitDecisions,
} from '../oversightView';

const REF = (n: number) => '0x' + String(n).padStart(64, '0');

function leg(over: Partial<OversightLeg> = {}): OversightLeg {
  return {
    settlementId: REF(1),
    legId: 0,
    role: 'mediator',
    roleIndex: 0,
    read: 'yes',
    values: {
      role: 'Mediator',
      roleIndex: 0,
      assetId: 3,
      amount: 5n,
      sender: '0xs',
      receiver: '0xr',
    },
    chain: {
      onChain: true,
      byteLength: 779,
      settlementStatus: 'Pending',
      mediatorStatus: 'Pending',
    },
    fromChainCopy: false,
    ...over,
  };
}

describe('oversightView', () => {
  it('a decision row needs role Mediator and both Pending statuses from the chain', () => {
    expect(isDecisionRow(leg())).toBe(true);
    expect(isDecisionRow(leg({ role: 'auditor', roleIndex: undefined }))).toBe(
      false,
    );
    expect(
      isDecisionRow(
        leg({
          chain: {
            onChain: true,
            settlementStatus: 'Rejected',
            mediatorStatus: 'Rejected',
          },
        }),
      ),
    ).toBe(false);
    expect(
      isDecisionRow(
        leg({
          chain: {
            onChain: true,
            settlementStatus: 'Pending',
            mediatorStatus: 'Affirmed',
          },
        }),
      ),
    ).toBe(false);
    // The indexer alone (no chain status) never makes a decision row.
    expect(
      isDecisionRow(
        leg({
          chain: { onChain: true },
          indexed: { final: true, memo: null, legCount: 1 },
        }),
      ),
    ).toBe(false);
  });

  it('groups by asset with counts and totals, over-the-limit legs last', () => {
    const groups = groupByAsset([
      leg({ values: { role: 'Auditor', assetId: 9, amount: 2n } }),
      leg({ read: 'over-limit', values: undefined }),
      leg(),
      leg({ values: { role: 'Auditor', assetId: 3, amount: 10n } }),
    ]);
    expect(groups.map((g) => [g.assetId, g.count, g.total])).toEqual([
      [3, 2, 15n],
      [9, 1, 2n],
      [null, 1, 0n],
    ]);
  });

  it('an over-limit row has no amount', () => {
    const v = keyView(leg({ read: 'over-limit', values: undefined }));
    expect(v.amount).toBeNull();
    expect(v.assetId).toBeNull();
    expect(v.role).toBe('Mediator 1');
  });

  it('shows both parties for a key holder, and a hidden one as null', () => {
    expect(keyView(leg())).toMatchObject({ sender: '0xs', receiver: '0xr' });
    expect(
      keyView(
        leg({
          role: 'auditor',
          roleIndex: undefined,
          values: { role: 'Auditor', assetId: 3, amount: 1n, sender: '0xs' },
        }),
      ),
    ).toMatchObject({ sender: '0xs', receiver: null, role: 'Auditor' });
  });

  it('public cells are the same whether or not the leg is read', () => {
    expect(publicCells(leg({ read: 'over-limit', values: undefined }))).toEqual(
      publicCells(leg()),
    );
  });

  it('puts decisions first', () => {
    const a = leg({
      legId: 1,
      chain: { onChain: true, settlementStatus: 'Executed' },
    });
    const b = leg({ legId: 2 });
    expect(splitDecisions([a, b])).toEqual({ decisions: [b], others: [a] });
  });
});
