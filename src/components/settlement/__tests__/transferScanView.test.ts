import type { SettlementChainData } from '@/types/settlement';
import { describe, expect, it } from 'vitest';
import {
  needsActionFor,
  scanProgressLine,
  scanResultLine,
} from '../transferScanView';

const REF = '0x' + '01'.repeat(32);

const chain = (
  status: string,
  sender: 'Pending' | 'Affirmed' | 'Finalized',
  receiver: 'Pending' | 'Affirmed' | 'Finalized',
): SettlementChainData => ({
  status,
  pendingAffirmations: 0,
  pendingFinalizations: 0,
  legCount: 1,
  legAffirmations: new Map([[0, { sender, receiver, mediators: new Map() }]]),
});

describe('needsActionFor', () => {
  const receiverLeg = {
    settlementId: REF,
    legId: 0,
    roles: ['receiver' as const],
    details: {
      settlementStatus: 'Executed',
      affirmations: [
        { party: 'Receiver' as const, keyIndex: null, status: 'Affirmed' },
      ],
      indexerBlock: 7787,
    },
  };

  it("prefers the chain's statuses", () => {
    expect(
      needsActionFor([receiverLeg], chain('Pending', 'Affirmed', 'Pending')),
    ).toEqual({
      action: 'affirm-receiver',
      label: 'Affirm as receiver',
      source: 'chain',
    });
  });

  it("falls back to the indexer's, with its block", () => {
    expect(needsActionFor([receiverLeg], undefined)).toEqual({
      action: 'claim',
      label: 'Claim (indexer, block 7,787)',
      source: 'indexer',
    });
  });

  it("never falls back to the indexer once the chain's data is loaded", () => {
    // Finalized and pruned: the chain holds no legs; the scan's snapshot said "Claim".
    const finalized: SettlementChainData = {
      status: 'Finalized',
      pendingAffirmations: 0,
      pendingFinalizations: 0,
      legCount: 0,
      legAffirmations: new Map(),
    };
    expect(needsActionFor([receiverLeg], finalized)).toBeNull();
  });

  it('labels the indexer hint with the block of the scan that found the leg', () => {
    const older = {
      ...receiverLeg,
      details: { ...receiverLeg.details, indexerBlock: 7000 },
    };
    expect(needsActionFor([older], undefined)?.label).toBe(
      'Claim (indexer, block 7,000)',
    );
    const noBlock = {
      ...receiverLeg,
      details: { ...receiverLeg.details, indexerBlock: undefined },
    };
    expect(needsActionFor([noBlock], undefined)?.label).toBe('Claim (indexer)');
  });

  it('is null when nothing is owed or nothing is known', () => {
    expect(
      needsActionFor([receiverLeg], chain('Executed', 'Affirmed', 'Finalized')),
    ).toBeNull();
    expect(
      needsActionFor([{ ...receiverLeg, details: undefined }], undefined),
    ).toBeNull();
  });
});

describe('scan lines', () => {
  it('says how far the scan got', () => {
    expect(scanProgressLine({ scanned: 120, total: 252, found: 3 })).toBe(
      'Checked 120 of 252 open legs · 3 are yours',
    );
    expect(
      scanResultLine({
        scanned: 81,
        found: 1,
        undecodable: 2,
        finalizedNumber: 7787,
        at: Date.UTC(2026, 11, 11, 12, 4),
      }),
    ).toMatch(
      /^Checked 81 open legs up to block 7,787 · 1 is yours · 2 could not be read · /,
    );
    expect(
      scanResultLine(
        {
          scanned: 0,
          found: 0,
          undecodable: 0,
          finalizedNumber: 9527,
          at: Date.UTC(2026, 11, 11, 12, 4),
        },
        9,
      ),
    ).toMatch(
      /^Checked 0 open legs up to block 9,527 · 0 new · 9 yours in all · /,
    );
    expect(
      scanResultLine(
        {
          scanned: 104,
          found: 9,
          undecodable: 0,
          finalizedNumber: 9517,
          at: Date.UTC(2026, 11, 11, 12, 4),
        },
        9,
      ),
    ).toMatch(/· 9 are yours · /);
  });
});
