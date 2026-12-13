// The auditor and mediator console renders before any scan: chain only (no indexer), with and
// without a selected key. Rendered to a string, with the app's contexts replaced by minimal
// values.
import type { ConfidentialKeyContextValue } from '@/context/confidential-key';
import { renderWithApp } from '@/test/render';
import { createElement as h } from 'react';
import { describe, expect, it } from 'vitest';
import { OversightPage } from '../OversightPage';

const render = (url: string, withKey = true): string =>
  renderWithApp(h(OversightPage), {
    url,
    keys: {
      selectedKey: withKey
        ? ({
            alias: 'Auditor',
            publicKey: '0x' + 'aa'.repeat(32),
            encryptionPublicKey: '0x' + 'bb'.repeat(32),
          } as ConfidentialKeyContextValue['selectedKey'])
        : null,
    },
  });

describe('OversightPage', () => {
  it('renders the roles card, the scan bar and the limit before a scan, chain only', () => {
    const html = render('/oversight');
    expect(html).toContain('data-testid="oversight-page"');
    expect(html).toContain('data-testid="oversight-roles"');
    expect(html).toContain('data-testid="oversight-scan"');
    expect(html).toContain('data-testid="oversight-limit"');
    expect(html).toContain('Source: chain only');
    expect(html).toContain('No indexer is available');
    expect(html).not.toContain('data-testid="oversight-amount"');
  });

  it('asks for an account when none is selected', () => {
    const html = render('/oversight', false);
    expect(html).toContain('Select a confidential account');
    expect(html).not.toContain('data-testid="oversight-scan"');
  });
});
