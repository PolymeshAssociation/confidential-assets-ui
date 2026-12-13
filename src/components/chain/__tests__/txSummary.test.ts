import { polymeshTheme } from '@/theme/mantine-theme';
import { MantineProvider } from '@mantine/core';
import type { ReactNode } from 'react';
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SummaryRow, TxSummary } from '../TxSummary';

const render = (node: ReactNode) =>
  renderToString(h(MantineProvider, { theme: polymeshTheme }, node));

const TX = '0x' + 'ab'.repeat(32);

describe('TxSummary', () => {
  it('shows the heading, the hash and the block through formatBlock', () => {
    const html = render(h(TxSummary, { txHash: TX, blockNumber: 1234567 }));
    expect(html).toContain('Transaction details');
    expect(html).toContain('Transaction hash');
    expect(html).toContain('Block number:');
    expect(html).toContain('1,234,567');
    // No explorer configured in tests: no link.
    expect(html).not.toContain('View on explorer');
  });

  it('takes another heading and lines above the hash', () => {
    const html = render(
      h(TxSummary, {
        txHash: TX,
        blockNumber: 1,
        title: 'Transfer',
        rows: h(SummaryRow, { label: 'Transfer ID', children: 'x' }),
      }),
    );
    expect(html).toContain('Transfer');
    expect(html).not.toContain('Transaction details');
    expect(html.indexOf('Transfer ID')).toBeLessThan(
      html.indexOf('Transaction hash'),
    );
  });
});
