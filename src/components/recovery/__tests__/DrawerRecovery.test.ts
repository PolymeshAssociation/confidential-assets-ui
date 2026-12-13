import { MantineProvider } from '@mantine/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DrawerRecovery } from '../DrawerRecovery';

// The dialog itself needs the app's providers; a marker shows whether it is mounted.
vi.mock('../RecoveryModal', () => ({
  RecoveryModal: (p: { assetIds: string[] }) =>
    createElement('div', { 'data-recovery-dialog': p.assetIds.join(',') }),
}));

const render = (props: { recoverable: boolean; open: boolean }) =>
  renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(DrawerRecovery, {
        assetId: '12',
        locked: false,
        onOpenChange: () => {},
        ...props,
      }),
    ),
  );

describe('DrawerRecovery', () => {
  it('offers Recover for a state recovery can rebuild', () => {
    const html = render({ recoverable: true, open: false });
    expect(html).toContain('>Recover<');
    expect(html).not.toContain('data-recovery-dialog');
  });

  it('keeps the dialog mounted after the save made the state usable', () => {
    // A successful save turns the row to `ok`: no button, but the open dialog must stay to
    // show its result and finish step 4.
    const html = render({ recoverable: false, open: true });
    expect(html).toContain('data-recovery-dialog="12"');
    expect(html).not.toContain('>Recover<');
  });

  it('shows nothing for a usable state with the dialog closed', () => {
    const html = render({ recoverable: false, open: false });
    expect(html).not.toContain('>Recover<');
    expect(html).not.toContain('data-recovery-dialog');
  });
});
