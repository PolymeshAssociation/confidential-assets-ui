import { SECTION_LABEL_WEIGHT } from '@/config/uiStyle';
import { polymeshTheme } from '@/theme/mantine-theme';
import { MantineProvider } from '@mantine/core';
import type { ReactNode } from 'react';
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TruncatedWithCopy } from '../../TruncatedWithCopy';
import { CopyIconButton } from '../CopyIconButton';
import { ProcessingBody } from '../ProcessingBody';
import { SectionLabel } from '../SectionLabel';
import { SuccessBody } from '../SuccessBody';
import { WizardStepper } from '../WizardStepper';

const render = (node: ReactNode) =>
  renderToString(h(MantineProvider, { theme: polymeshTheme }, node)).replace(
    /<style[\s\S]*<\/style>/,
    '',
  );

const KEY = '0x' + '12345678'.repeat(7) + 'abcdef01';

describe('CopyIconButton', () => {
  it('is a labelled icon button; "Copy" without a label', () => {
    expect(render(h(CopyIconButton, { value: KEY }))).toContain(
      'aria-label="Copy"',
    );
    const html = render(
      h(CopyIconButton, { value: KEY, label: 'Copy identity', size: 'xs' }),
    );
    expect(html).toContain('aria-label="Copy identity"');
    expect(html).toContain('width="14"');
  });
});

describe('TruncatedWithCopy', () => {
  it('shows the first and last six digits with one ellipsis, and a copy button', () => {
    const html = render(h(TruncatedWithCopy, { value: KEY, label: 'Hash' }));
    expect(html).toContain('0x123456…cdef01');
    expect(html).not.toContain('...');
    expect(html).toContain('aria-label="Copy Hash"');
  });
});

describe('SectionLabel', () => {
  it('is small, upper case, dimmed, at the style weight', () => {
    const html = render(h(SectionLabel, null, 'Amount'));
    expect(html).toContain('>Amount<');
    expect(html).toContain('data-size="xs"');
    expect(html).toMatch(/text-transform:\s*uppercase/);
    expect(html).toMatch(new RegExp(`font-weight:\\s*${SECTION_LABEL_WEIGHT}`));
  });
});

describe('ProcessingBody', () => {
  it('shows a loader, the message and the hint', () => {
    const html = render(
      h(ProcessingBody, { message: 'Proving…', hint: 'Please wait.' }),
    );
    expect(html).toContain('mantine-Loader');
    expect(html).toContain('>Proving…<');
    expect(html).toContain('>Please wait.<');
  });
});

describe('SuccessBody', () => {
  it('shows the title, the subtitle, the details and the test id', () => {
    const html = render(
      h(
        SuccessBody,
        { title: 'Done!', subtitle: 'All of it.', testId: 'the-result' },
        'details',
      ),
    );
    expect(html).toContain('>Done!<');
    expect(html).toContain('>All of it.<');
    expect(html).toContain('details');
    expect(html).toContain('data-testid="the-result"');
  });
});

describe('WizardStepper', () => {
  it('is a small stepper outside a phone', () => {
    const html = render(
      h(WizardStepper, {
        active: 0,
        children: [
          h(WizardStepper.Step, { key: 1, label: 'One' }, 'body'),
          h(WizardStepper.Step, { key: 2, label: 'Two' }),
        ],
      }),
    );
    expect(html).toContain('data-size="sm"');
    expect(html).toContain('One');
  });
});
