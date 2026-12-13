import type {
  IndexedSettlement,
  IndexedSettlementRow,
} from '@/services/indexer';
import type { SettlementDetailsChainData } from '@/types/settlement';
import { describe, expect, it } from 'vitest';
import { OBSERVER_COPY } from '../observerCopy';
import type { LegReading } from '../observerView';
import {
  assetLabel,
  contentCells,
  fromChainDetails,
  fromIndexerSettlement,
  pageLegs,
  prunedWithoutIndexer,
  publicCells,
  readRoleOf,
  rolesByTransfer,
  rowView,
  statusLabel,
} from '../observerView';

const ID = '0x' + '11'.repeat(32);
const LEG_HEX = '0x' + 'ab'.repeat(876);

const chainDetails: SettlementDetailsChainData = {
  settlementId: ID,
  status: 'Pending',
  pendingAffirmations: 2,
  pendingFinalizations: 0,
  legIds: [0],
  legAffirmations: new Map([
    [
      0,
      {
        sender: 'Affirmed',
        receiver: 'Pending',
        mediators: new Map([[0, 'Pending']]),
      },
    ],
  ]),
  encryptedLegs: new Map([[0, LEG_HEX]]),
  memo: 'Demo transfer',
};

const decrypted = (
  role: 'sender' | 'auditor' | 'mediator',
): Extract<LegReading, { kind: 'decrypted' }> => ({
  kind: 'decrypted',
  role,
  asset: 'Demo Bond (DBOND) · ID 3',
  amount: '125.00 DBOND',
  sender: '0x' + 'aa'.repeat(32),
  receiver: '0x' + 'bb'.repeat(32),
});

describe('fromChainDetails', () => {
  it('keeps what the chain stores of each leg', () => {
    const s = fromChainDetails(chainDetails);
    expect(s).toMatchObject({
      settlementId: ID,
      status: 'Pending',
      memo: 'Demo transfer',
      legCount: 1,
      source: 'chain',
    });
    expect(s.legs[0]).toEqual({
      legId: 0,
      encryptedHex: LEG_HEX,
      byteLength: 876,
      mediatorCount: 1,
      sender: 'Affirmed',
      receiver: 'Pending',
      mediators: [{ index: 0, status: 'Pending' }],
    });
    expect(statusLabel(s)).toBe('Pending');
  });
});

describe('the public column', () => {
  const leg = fromChainDetails(chainDetails).legs[0];

  it('is the same in observer mode and in key mode, whatever the key read', () => {
    const before = publicCells(leg);
    for (const reading of [
      undefined,
      decrypted('sender'),
      decrypted('auditor'),
      { kind: 'unreadable' } as const,
    ]) {
      contentCells('key', reading, 'Demo: Auditor');
      expect(publicCells(leg)).toEqual(before);
    }
    expect(before.map((c) => c.label)).toEqual([
      'Encrypted leg',
      'Size',
      'Mediators',
      'Sender',
      'Receiver',
      'Mediator 0',
    ]);
    expect(before[1].value).toBe('876 bytes');
  });
});

describe('the contents column', () => {
  it('is "Encrypted" in observer mode, even with a reading', () => {
    for (const reading of [undefined, decrypted('sender')]) {
      const c = contentCells('public', reading, 'A');
      expect(c.cells.map((x) => x.value)).toEqual([null, null, null, null]);
      expect(c.note).toBeNull();
      expect(c.party).toBe(false);
    }
  });

  it('fills the same cells for a party, and offers Transfers', () => {
    const c = contentCells('key', decrypted('sender'), 'Demo: Investor A');
    expect(c.cells.map((x) => x.label)).toEqual([
      'Asset',
      'Amount',
      'Sender',
      'Receiver',
    ]);
    expect(c.cells[1].value).toBe('125.00 DBOND');
    expect(c.note).toContain('Demo: Investor A');
    expect(c.party).toBe(true);
  });

  it('says why an auditor and a mediator can read it', () => {
    const a = contentCells('key', decrypted('auditor'), 'Demo: Auditor');
    expect(a.note).toContain(OBSERVER_COPY.asAuditor);
    expect(a.party).toBe(false);
    const m = contentCells('key', decrypted('mediator'), 'Demo: Mediator');
    expect(m.note).toContain(OBSERVER_COPY.asMediator);
  });

  it('stays "Encrypted" for a key that is no party, with the reason', () => {
    const c = contentCells('key', { kind: 'unreadable' }, 'Other');
    expect(c.cells.every((x) => x.value === null)).toBe(true);
    expect(c.note).toBe(OBSERVER_COPY.unreadable);
  });

  it('says when the leg hides a side from the key', () => {
    const c = contentCells(
      'key',
      { ...decrypted('sender'), receiver: null },
      'A',
    );
    expect(c.cells[3]).toEqual({
      label: 'Receiver',
      value: 'Hidden from this key',
      hex: false,
    });
  });
});

describe('a transfer the chain has pruned', () => {
  const indexed: IndexedSettlement = {
    settlementId: ID,
    status: 'Finalized',
    memo: 'Demo transfer',
    legCount: 1,
    legs: [
      {
        settlementId: ID,
        legId: 0,
        encryptedData: LEG_HEX,
        createdEventId: '0000000100/0000000002',
        createdBlock: 100,
        createdAtMs: 0,
        settlement: { status: 'Finalized', memo: 'Demo transfer', legCount: 1 },
        affirmations: [
          { party: 'Sender', keyIndex: null, status: 'Finalized' },
          { party: 'Receiver', keyIndex: null, status: 'Finalized' },
          { party: 'Mediator', keyIndex: 0, status: 'Affirmed' },
        ],
      },
    ],
  };

  it('comes from the indexer, labelled with its block', () => {
    const s = fromIndexerSettlement(indexed, 1234);
    expect(s.source).toBe('indexer');
    expect(statusLabel(s)).toBe('Finalized (indexer, block 1,234)');
    expect(s.legs[0]).toMatchObject({
      sender: 'Finalized',
      receiver: 'Finalized',
      mediatorCount: 1,
      byteLength: 876,
    });
  });

  it('has no legs without an indexer', () => {
    const s = prunedWithoutIndexer(ID, 'Finalized');
    expect(s.legs).toEqual([]);
    expect(s.source).toBe('pruned');
  });
});

describe('rowView', () => {
  const row: IndexedSettlementRow = {
    settlementId: ID,
    status: 'Pending',
    memo: null,
    legCount: 1,
    createdBlock: 105,
    createdAtMs: 1,
    legs: [{ legId: 0, encryptedData: LEG_HEX }],
  };

  it('marks a row above the finalized head "not final yet"', () => {
    expect(rowView(row, 100).notFinal).toBe(true);
    expect(rowView(row, 105).notFinal).toBe(false);
    expect(rowView(row, null).notFinal).toBe(false);
  });
});

describe('key mode helpers', () => {
  it("gives each transfer of a page the key's roles from one scan", () => {
    const rows = [
      {
        settlementId: 'a',
        legs: [
          { legId: 0, encryptedData: '0x01' },
          { legId: 1, encryptedData: '0x02' },
        ],
      },
      { settlementId: 'b', legs: [{ legId: 0, encryptedData: '0x03' }] },
      { settlementId: 'c', legs: [{ legId: 0, encryptedData: '0x04' }] },
    ] as unknown as IndexedSettlementRow[];
    const legs = pageLegs(rows);
    expect(legs.map((l) => `${l.settlementId}:${l.legId}`)).toEqual([
      'a:0',
      'a:1',
      'b:0',
      'c:0',
    ]);
    const roles = rolesByTransfer(legs, [
      { ok: true, role: 'Sender' },
      { ok: true, role: 'Receiver', mediatorIndex: 0 },
      { ok: true },
      { ok: false, code: 'DecodeFailed' },
    ]);
    expect(roles).toEqual(new Map([['a', ['sender', 'receiver', 'mediator']]]));
  });

  it('reads a party first, then a mediator, then an auditor', () => {
    expect(readRoleOf(['mediator', 'sender'])).toBe('sender');
    expect(readRoleOf(['mediator'])).toBe('mediator');
    expect(readRoleOf(['auditor'])).toBe('auditor');
  });

  it('labels an asset by name, symbol and ID', () => {
    expect(assetLabel('3', { name: 'Demo Bond', symbol: 'DBOND' })).toBe(
      'Demo Bond (DBOND) · ID 3',
    );
    expect(assetLabel('3', null)).toBe('Asset 3');
  });
});
