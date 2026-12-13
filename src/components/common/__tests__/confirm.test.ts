import { polymeshTheme } from '@/theme/mantine-theme';
import { MantineProvider } from '@mantine/core';
import type { ReactNode } from 'react';
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InlineConfirm } from '../InlineConfirm';
import { confirmAction } from '../confirmAction';

const openConfirmModal = vi.fn();
vi.mock('@mantine/modals', () => ({
  modals: { openConfirmModal: (o: unknown) => openConfirmModal(o) },
}));

const render = (node: ReactNode) =>
  renderToString(h(MantineProvider, { theme: polymeshTheme }, node)).replace(
    /<style[\s\S]*?<\/style>/g,
    '',
  );
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

describe('confirmAction', () => {
  beforeEach(() => openConfirmModal.mockReset());

  it('opens a confirm dialog with Cancel, the label and colour, and runs onConfirm', async () => {
    const onConfirm = vi.fn(async () => {});
    confirmAction({
      title: 'Delete draft',
      body: 'Sure?',
      confirmLabel: 'Delete',
      cancelLabel: 'Keep it',
      confirmColor: 'red',
      size: 'sm',
      onConfirm,
    });
    const opts = openConfirmModal.mock.calls[0]![0];
    expect(opts).toMatchObject({
      title: 'Delete draft',
      children: 'Sure?',
      labels: { confirm: 'Delete', cancel: 'Keep it' },
      confirmProps: { color: 'red' },
      size: 'sm',
    });
    opts.onConfirm();
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('defaults to "Cancel", the theme colour and size', () => {
    confirmAction({
      title: 'T',
      body: 'B',
      confirmLabel: 'OK',
      onConfirm: vi.fn(),
    });
    const opts = openConfirmModal.mock.calls[0]![0];
    expect(opts.labels).toEqual({ confirm: 'OK', cancel: 'Cancel' });
    expect(opts).not.toHaveProperty('confirmProps');
    expect(opts).not.toHaveProperty('size');
  });
});

describe('InlineConfirm', () => {
  const base = {
    text: 'Reject this leg?',
    confirmLabel: 'Reject',
    onConfirm: vi.fn(),
  };

  it('row: the text, then confirm and cancel; busy spins confirm and disables cancel', () => {
    const html = render(
      h(InlineConfirm, { ...base, onCancel: vi.fn(), busy: true, testId: 'x' }),
    );
    expect(text(html)).toBe('Reject this leg? Reject Cancel');
    expect(html).toContain('data-testid="x"');
    expect(html).toContain('data-loading="true"');
    expect(html.match(/disabled=""/g)?.length).toBe(2); // the loading confirm and the cancel
  });

  it('block: the text over a lone confirm, disabled while busy elsewhere', () => {
    const html = render(
      h(InlineConfirm, {
        ...base,
        layout: 'block',
        color: 'yellow',
        disabled: true,
      }),
    );
    expect(text(html)).toBe('Reject this leg? Reject');
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('data-loading');
  });

  it('alert: the text as the title, the cancel never disabled', () => {
    const html = render(
      h(InlineConfirm, {
        ...base,
        layout: 'alert',
        disabled: true,
        onCancel: vi.fn(),
        cancelLabel: 'Keep it',
      }),
    );
    expect(html).toContain('mantine-Alert-title');
    expect(text(html)).toBe('Reject this leg? Reject Keep it');
    expect(html.match(/disabled=""/g)?.length).toBe(1);
  });
});
