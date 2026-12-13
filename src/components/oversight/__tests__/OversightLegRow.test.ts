// A row's party lookup runs only on request: before it, the row offers the lookup with its
// disclosure and shows no account, even one already looked up elsewhere on the page.
import type { PartyLookup } from '@/hooks/usePartyAccounts';
import type { OversightLeg } from '@/services/confidential/oversightScan';
import { renderWithApp } from '@/test/render';
import { createElement as h } from 'react';
import { describe, expect, it } from 'vitest';
import { OversightLegRow } from '../OversightLegRow';
import { OVERSIGHT_COPY } from '../oversightCopy';

const SENDER = '0x' + '5e'.repeat(32);
const RECEIVER = '0x' + 'ec'.repeat(32);
const ACCOUNT = '0x' + 'ac'.repeat(32);

const leg: OversightLeg = {
  settlementId: '0x' + '01'.repeat(32),
  legId: 0,
  role: 'auditor',
  read: 'yes',
  values: { assetId: 3, amount: 10n, sender: SENDER, receiver: RECEIVER },
  chain: { onChain: true, settlementStatus: 'Pending', byteLength: 876 },
  fromChainCopy: false,
} as OversightLeg;

const lookups = new Map<string, PartyLookup>([
  [SENDER, { status: 'done', account: { accountPublicKey: ACCOUNT } }],
] as [string, PartyLookup][]);

function render(partiesRequested: boolean): string {
  return renderWithApp(
    h(OversightLegRow, {
      leg,
      asset: undefined,
      lookups,
      partiesRequested,
      onLookUpParties: () => {},
      onOpen: () => {},
      onReadWithoutLimit: () => {},
      busy: false,
    }),
  );
}

describe('OversightLegRow party lookup', () => {
  it('before a request: the button and its disclosure, no account', () => {
    const html = render(false);
    expect(html).toContain(OVERSIGHT_COPY.partiesLookup);
    expect(html).toContain(
      'Whoever runs the node learns which keys were asked about.',
    );
    expect(html).not.toContain(ACCOUNT.slice(0, 8));
  });

  it('after a request: the accounts found, no button', () => {
    const html = render(true);
    expect(html).not.toContain(OVERSIGHT_COPY.partiesLookup);
    expect(html).toContain(ACCOUNT.slice(0, 8));
  });
});
