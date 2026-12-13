import {
  BADGE_DEFAULTS,
  LEG_STATUS_COLOR,
  ROLE_COLOR,
  SETTLEMENT_STATUS_COLOR,
} from '@/config/uiStyle';
import { polymeshTheme } from '@/theme/mantine-theme';
import type { LegStatus, SettlementRole } from '@/types/settlement';
import { MantineProvider } from '@mantine/core';
import type { ReactNode } from 'react';
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FromIndexerBadge } from '../FromIndexerBadge';
import { LegStatusBadge } from '../LegStatusBadge';
import { RoleBadge } from '../RoleBadge';
import { SettlementStatusBadge } from '../SettlementStatusBadge';

/** The badge's markup, without the theme's style sheet. */
const render = (node: ReactNode) =>
  renderToString(h(MantineProvider, { theme: polymeshTheme }, node)).replace(
    /<style[\s\S]*<\/style>/,
    '',
  );

/** The colour name the badge's text was given (`--mantine-color-<name>-light-color`). */
const colorOf = (html: string) =>
  html.match(/--mantine-color-([a-z]+)-light-color/)?.[1];

describe('badges take the theme defaults', () => {
  it('light and small unless a size is given', () => {
    const html = render(h(RoleBadge, { role: 'sender' }));
    expect(html).toContain(`data-variant="${BADGE_DEFAULTS.variant}"`);
    expect(html).toContain(`data-size="${BADGE_DEFAULTS.size}"`);
    expect(render(h(RoleBadge, { role: 'sender', size: 'xs' }))).toContain(
      'data-size="xs"',
    );
  });
});

describe('SettlementStatusBadge', () => {
  it('colours a status from any source; text is the status or the label', () => {
    for (const [status, color] of Object.entries(SETTLEMENT_STATUS_COLOR)) {
      const html = render(
        h(SettlementStatusBadge, { status: status.toUpperCase() }),
      );
      expect(colorOf(html)).toBe(color);
      expect(html).toContain(`>${status.toUpperCase()}</span>`);
    }
    const labelled = render(
      h(SettlementStatusBadge, {
        status: 'Finalized',
        label: 'Settled',
        testId: 'observer-status',
      }),
    );
    expect(labelled).toContain('>Settled</span>');
    expect(labelled).toContain('data-testid="observer-status"');
  });
  it('an unknown status is gray', () => {
    expect(colorOf(render(h(SettlementStatusBadge, { status: 'Odd' })))).toBe(
      'gray',
    );
  });
});

describe('LegStatusBadge', () => {
  it('writes "<label>: <status>" in the status colour, with an icon when asked', () => {
    for (const status of Object.keys(LEG_STATUS_COLOR) as LegStatus[]) {
      const html = render(
        h(LegStatusBadge, { status, label: 'Mediator 1', withIcon: true }),
      );
      expect(colorOf(html)).toBe(LEG_STATUS_COLOR[status]);
      expect(html).toContain(`>Mediator 1: ${status}</span>`);
      expect(html).toContain('tabler-icon');
    }
    const plain = render(h(LegStatusBadge, { status: 'Pending' }));
    expect(plain).toContain('>Pending</span>');
    expect(plain).not.toContain('tabler-icon');
  });
});

describe('RoleBadge', () => {
  it('colours each role; text is the label, else the role', () => {
    for (const role of Object.keys(ROLE_COLOR) as SettlementRole[]) {
      const html = render(h(RoleBadge, { role }));
      expect(colorOf(html)).toBe(ROLE_COLOR[role]);
      expect(html).toContain(`>${role}</span>`);
    }
    const html = render(
      h(RoleBadge, {
        role: 'receiver',
        label: 'You: Receiver',
        testId: 'observer-role-badge',
      }),
    );
    expect(html).toContain('>You: Receiver</span>');
    expect(html).toContain('data-testid="observer-role-badge"');
  });
});

describe('FromIndexerBadge', () => {
  it('says where the data came from', () => {
    const html = render(h(FromIndexerBadge));
    expect(html).toContain('>From the indexer</span>');
    expect(colorOf(html)).toBe('grape');
  });
});
