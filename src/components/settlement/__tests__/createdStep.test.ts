import { AssetContext } from '@/context/asset/AssetContext';
import type { AssetContextValue } from '@/context/asset/types';
import type { SettleInstantlyOutput } from '@/context/settlement/types';
import { renderWithApp } from '@/test/render';
import { createElement as h } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { INSTANT_UNKNOWN_KEPT } from '../instantSettleCopy';
import type { CreatedStepProps } from '../steps/CreatedStep';
import { CreatedStep } from '../steps/CreatedStep';

const ID = '0x' + '12'.repeat(32);
const TX = '0x' + '34'.repeat(32);

const base: CreatedStepProps = {
  unknownRef: null,
  unknownInstant: false,
  instantResult: null,
  title: 'Transfer instruction created!',
  details: {
    heading: 'Transfer details',
    idLabel: 'Transfer ID',
    rows: [
      { label: 'Asset:', value: 'Gold' },
      { label: 'Amount:', value: '5 GLD' },
    ],
  },
  settlementId: ID,
  txHash: TX,
  blockNumber: 16646,
  chainRecord: null,
  nextSteps: ['1. Share the transfer ID with the receiver', '2. Then this'],
  onClose: vi.fn(),
};

/** The step inside the app's stub contexts, with no registered assets. */
const render = (props: Partial<CreatedStepProps>) =>
  renderWithApp(
    h(
      AssetContext.Provider,
      {
        value: { registeredAssets: [] } as unknown as AssetContextValue,
      },
      h(CreatedStep, { ...base, ...props }),
    ),
  );

describe('CreatedStep', () => {
  it('shows the created transfer: title, ID, rows, transaction, next steps', () => {
    const html = render({});
    expect(html).toContain('Transfer instruction created!');
    expect(html).toContain('Transfer details');
    expect(html).toContain('Transfer ID');
    expect(html).toContain('Asset:');
    expect(html).toContain('Gold');
    expect(html).toContain('5 GLD');
    expect(html).toContain('Transaction hash');
    expect(html).toContain('Block number:');
    expect(html).toContain('16,646');
    expect(html).toContain('Next steps');
    expect(html).toContain('1. Share the transfer ID with the receiver');
    expect(html).toContain('2. Then this');
    expect(html).not.toContain('Outcome unknown');
  });

  it('shows an unknown outcome instead, with the instant line only for an instant settlement', () => {
    const plain = render({ unknownRef: ID });
    expect(plain).toContain('Outcome unknown');
    expect(plain).toContain('Settlement reference');
    expect(plain).not.toContain('Transfer instruction created!');
    // The apostrophe is escaped in HTML text; compare without it.
    const kept = INSTANT_UNKNOWN_KEPT.split('’')[1];
    expect(plain).not.toContain(kept);
    expect(render({ unknownRef: ID, unknownInstant: true })).toContain(kept);
  });

  it("shows the instant settlement's result when there is one", () => {
    const result: SettleInstantlyOutput = {
      settlementId: ID,
      txHash: TX,
      blockNumber: 7,
      legCount: 1,
      parties: [
        {
          name: 'Alice',
          accountPublicKey: ID,
          assetId: '3',
          legId: 0,
          role: 'sender',
          balance: '95',
          status: 'committed',
          nullifier: '0x01',
        },
        {
          name: 'Bob',
          accountPublicKey: TX,
          assetId: '3',
          legId: 0,
          role: 'receiver',
          balance: '5',
          status: 'flagged',
          nullifier: '0x02',
        },
      ],
      proofBytes: 10,
      proofCount: 2,
      submitter: '5F',
    };
    const html = render({ instantResult: result });
    expect(html).toContain('data-testid="instant-settle-result"');
    expect(html).toContain('Settled in one transaction');
    expect(html).toContain('Every party');
    expect(html).toContain('95 asset 3');
    expect(html).toContain('being checked against the chain');
    expect(html).not.toContain('Transfer instruction created!');
  });
});
