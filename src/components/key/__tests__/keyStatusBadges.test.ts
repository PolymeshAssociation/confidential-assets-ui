import { DEMO_ACCOUNT_PUBLIC_KEYS } from '@/config/demoKeys';
import type { ConfidentialKey } from '@/context/confidential-key/types';
import type {
  RoleRequirement,
  RoleRequirements,
} from '@/services/confidential/roleClaims';
import { polymeshTheme } from '@/theme/mantine-theme';
import { MantineProvider } from '@mantine/core';
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { KeyActions } from '../KeyActions';
import { KeyStatusBadges } from '../KeyStatusBadges';
import type { KeyListItem } from '../keyListItem';

const key = (extra: Partial<ConfidentialKey> = {}): ConfidentialKey => ({
  alias: 'Alice',
  publicKey: '0x' + 'aa'.repeat(32),
  encryptionPublicKey: '0x' + 'bb'.repeat(32),
  createdAt: 0,
  account: 0,
  legacy: false,
  ...extra,
});

const item = (extra: Partial<KeyListItem> = {}): KeyListItem => ({
  key: key(),
  selected: false,
  unlocked: false,
  refused: false,
  roleRequirements: null,
  roleLookup: undefined,
  ...extra,
});

const render = (i: KeyListItem, compact = false) =>
  renderToString(
    h(
      MantineProvider,
      { theme: polymeshTheme },
      h(KeyStatusBadges, { item: i, compact }),
    ),
  ).replace(/<style[\s\S]*?<\/style>/g, '');

/** The badge labels, in order. */
const labels = (html: string) =>
  [
    ...html.matchAll(/class="[^"]*mantine-Badge-label[^"]*"[^>]*>([^<]*)</g),
  ].map((m) => m[1]);

const DID = '0x' + 'dd'.repeat(32);

describe('KeyStatusBadges', () => {
  it('a selected, unlocked, registered key: in that order, light, with the shield on Registered', () => {
    const html = render(
      item({
        key: key({ registeredDid: DID }),
        selected: true,
        unlocked: true,
      }),
    );
    expect(labels(html)).toEqual(['Selected', 'Unlocked', 'Registered']);
    expect(html).toContain('data-variant="light"');
    expect(html).not.toContain('data-variant="filled"');
    expect(html).toContain('tabler-icon-shield-check');
  });

  it('the table look: whole labels, no shield', () => {
    const html = render(
      item({ key: key({ registeredDid: DID }), selected: true }),
      true,
    );
    expect(labels(html)).toEqual(['Selected', 'Registered']);
    expect(html).toMatch(/overflow:\s*visible/);
    expect(html).not.toContain('tabler-icon-shield-check');
  });

  it('nothing for an unselected, unregistered key', () => {
    expect(labels(render(item()))).toEqual([]);
  });

  it('a legacy key is "Unsupported"', () => {
    expect(labels(render(item({ key: key({ legacy: true }) })))).toEqual([
      'Unsupported (pre-v1 key)',
    ]);
  });

  it('a demo key, and "Not checked" when the registration lookup failed', () => {
    const html = render(
      item({
        key: key({
          publicKey: DEMO_ACCOUNT_PUBLIC_KEYS[0]!,
          registrationCheckFailed: true,
        }),
      }),
    );
    expect(labels(html)).toEqual(['Demo key', 'Not checked']);
    expect(html).toContain('data-testid="demo-key-badge"');
  });

  it("a registered key's role badges where the network gates a role", () => {
    const auditor = { role: 'Auditor' } as unknown as RoleRequirement;
    const requirements = {
      Auditor: auditor,
      Mediator: null,
    } as unknown as RoleRequirements;
    const html = render(
      item({
        key: key({ registeredDid: DID }),
        roleRequirements: requirements,
        roleLookup: { state: 'loading' },
      }),
    );
    expect(labels(html)).toEqual(['Registered', 'Auditor: checking…']);
    // Not for an unregistered key.
    expect(
      render(
        item({
          roleRequirements: requirements,
          roleLookup: { state: 'loading' },
        }),
      ),
    ).not.toContain('checking…');
  });
});

describe('KeyActions', () => {
  const handlers = {
    select: vi.fn(),
    lock: vi.fn(),
    exportKey: vi.fn(),
    rename: vi.fn(),
    changePassword: vi.fn(),
    delete: vi.fn(),
    addAccount: vi.fn(),
  };
  const icons = (i: KeyListItem, variant: 'light' | 'subtle') =>
    [
      ...renderToString(
        h(
          MantineProvider,
          { theme: polymeshTheme },
          h(KeyActions, { item: i, handlers, variant }),
        ),
      ).matchAll(/tabler-icon-([a-z-]+)/g),
    ].map((m) => m[1]);

  it('cards: lock (unlocked only), export, rename, password, delete', () => {
    expect(icons(item({ selected: true, unlocked: true }), 'light')).toEqual([
      'lock',
      'download',
      'edit',
      'shield-check',
      'trash',
    ]);
    expect(icons(item(), 'light')).toEqual([
      'download',
      'edit',
      'shield-check',
      'trash',
    ]);
  });

  it('table: also "Add account", after export', () => {
    expect(icons(item(), 'subtle')).toEqual([
      'download',
      'users-plus',
      'edit',
      'shield-check',
      'trash',
    ]);
  });

  it('a legacy key can only be renamed or deleted', () => {
    const legacy = item({ key: key({ legacy: true }) });
    expect(icons(legacy, 'light')).toEqual(['edit', 'trash']);
    expect(icons(legacy, 'subtle')).toEqual(['edit', 'trash']);
  });
});
