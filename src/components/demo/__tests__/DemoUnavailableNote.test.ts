import { renderWithApp } from '@/test/render';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { DemoUnavailableNote } from '../DemoUnavailableNote';
import { DEMO_GATE_COPY, DEV_CHAIN_HINT } from '../demoGateCopy';

const render = (reason: Parameters<typeof DemoUnavailableNote>[0]['reason']) =>
  renderWithApp(createElement(DemoUnavailableNote, { reason }));

const escaped = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/'/g, '&#x27;').replace(/"/g, '&quot;');

describe('DemoUnavailableNote', () => {
  it('says why, with how to run the demo locally', () => {
    const html = render('not-development-chain');
    expect(html).toContain(escaped(DEMO_GATE_COPY['not-development-chain']));
    expect(html).toContain(escaped(DEV_CHAIN_HINT));
  });

  it('offers no local-chain hint on a public network', () => {
    const html = render('public-network');
    expect(html).toContain(escaped(DEMO_GATE_COPY['public-network']));
    expect(html).not.toContain(escaped(DEV_CHAIN_HINT));
  });
});
