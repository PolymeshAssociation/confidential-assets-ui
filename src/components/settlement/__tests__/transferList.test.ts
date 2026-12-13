import { renderWithApp } from '@/test/render';
import type { SettlementRecord } from '@/types/settlement';
import { createElement as h } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { TransferCard } from '../TransferCard';
import { TransferTable } from '../TransferTable';
import type { TransferRowView } from '../transferListView';

const settlement: SettlementRecord = {
  version: 1,
  settlementId: '0x' + 'ab'.repeat(32),
  accountPublicKey: '0xacc',
  genesisHash: '0xgen',
  roles: ['sender', 'mediator'],
  createdAt: Date.UTC(2026, 11, 1),
};

const loaded: TransferRowView = {
  settlement,
  loading: false,
  chainData: {
    status: 'Pending',
    pendingAffirmations: 2,
    pendingFinalizations: 0,
    legCount: 1,
    legAffirmations: new Map([
      [0, { sender: 'Affirmed', receiver: 'Pending', mediators: new Map() }],
    ]),
    memo: 'Lunch',
  },
  needsAction: { action: 'claim', label: 'Claim', source: 'chain' },
};

const unknown: TransferRowView = {
  settlement: { ...settlement, outcomeUnknown: true },
  loading: false,
};

const text = (html: string) =>
  html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const handlers = { onOpen: vi.fn(), onRemoved: vi.fn() };

describe('TransferCard and TransferTable show the same row', () => {
  it('roles, the owed action, the status and the leg count', () => {
    const card = renderWithApp(h(TransferCard, { row: loaded, ...handlers }));
    const table = renderWithApp(
      h(TransferTable, {
        rows: [loaded],
        sortField: 'date',
        sortDirection: 'desc',
        onSort: vi.fn(),
        ...handlers,
      }),
    );
    for (const html of [card, table]) {
      expect(html).toContain('data-testid="needs-action"');
      expect(text(html)).toMatch(/sender .*mediator .*Claim/);
      expect(text(html)).toContain('Pending');
    }
    expect(text(card)).toContain('Awaiting affirmation: 2');
    expect(text(card)).toContain('Memo: Lunch');
    expect(text(table)).toContain('2 to affirm');
  });

  it('the outcome-unknown badge with Remove where nothing is on chain', () => {
    const card = renderWithApp(h(TransferCard, { row: unknown, ...handlers }));
    const table = renderWithApp(
      h(TransferTable, {
        rows: [unknown],
        sortField: 'date',
        sortDirection: 'desc',
        onSort: vi.fn(),
        ...handlers,
      }),
    );
    for (const html of [card, table]) {
      expect(text(html)).toContain('Outcome unknown');
      expect(text(html)).toContain('Remove');
    }
  });

  it('a loading row', () => {
    const row = { settlement, loading: true };
    expect(
      text(renderWithApp(h(TransferCard, { row, ...handlers }))),
    ).toContain('Loading details...');
    expect(
      renderWithApp(
        h(TransferTable, {
          rows: [row],
          sortField: 'date',
          sortDirection: 'desc',
          onSort: vi.fn(),
          ...handlers,
        }),
      ),
    ).toContain('mantine-Loader');
  });
});
