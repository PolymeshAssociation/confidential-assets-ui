import { hex32 } from '@/test/hex';
import { renderWithApp } from '@/test/render';
import { createElement as h } from 'react';
import { describe, expect, it } from 'vitest';
import { DraftLegMediators } from '../draft/DraftLegMediators';
import {
  ASSET_MEDIATORS_NOW,
  MEDIATORS_READ_FAILED,
  MEDIATOR_SHARED_KEY,
} from '../draftCopy';
import type { PartyView } from '../legActions';

const ACC_M = hex32('d4');
const ENC_M = hex32('c3');
const ACC_N = hex32('e5');

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');

const partyOf = (encryptionKey: string | null): PartyView =>
  encryptionKey === null
    ? { kind: 'hidden' }
    : {
        kind: 'known',
        encryptionKey,
        accountPublicKey: ACC_M,
        did: null,
        localName: 'Mediator key',
      };

const render = (p: Partial<Parameters<typeof DraftLegMediators>[0]>) =>
  text(
    renderWithApp(
      h(DraftLegMediators, {
        mediators: { state: 'loading' },
        selfAccount: null,
        partyOf,
        onRetryLookup: () => {},
        onRetry: () => {},
        ...p,
      }),
    ),
  );

describe('DraftLegMediators', () => {
  it('says the list is the asset’s now, in every state', () => {
    expect(render({})).toContain('Reading the asset’s mediators');
    expect(render({})).toContain(ASSET_MEDIATORS_NOW);
    expect(render({ mediators: { state: 'failed' } })).toContain(
      MEDIATORS_READ_FAILED,
    );
    expect(render({ mediators: { state: 'ready', value: [] } })).toContain(
      'None',
    );
  });

  it('names a mediator with its own key; marks the selected key "You"', () => {
    const t = render({
      mediators: {
        state: 'ready',
        value: [{ accountKey: ACC_M, encryptionKey: ENC_M }],
      },
      selfAccount: ACC_M.toUpperCase().replace('0X', '0x'),
    });
    expect(t).toContain('Mediator key');
    expect(t).toContain('You');
    expect(t).not.toContain('Mediator 1');
  });

  it('numbers several, and shows a shared-key mediator by its account', () => {
    const t = render({
      mediators: {
        state: 'ready',
        value: [
          { accountKey: ACC_M, encryptionKey: ENC_M },
          { accountKey: ACC_N, encryptionKey: null },
        ],
      },
    });
    expect(t).toContain('Mediator 1');
    expect(t).toContain('Mediator 2');
    expect(t).toContain(MEDIATOR_SHARED_KEY);
    expect(t).not.toContain('You');
  });
});
