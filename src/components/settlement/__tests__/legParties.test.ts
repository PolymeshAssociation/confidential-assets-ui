import { renderWithApp } from '@/test/render';
import { createElement as h } from 'react';
import { describe, expect, it } from 'vitest';
import { LegParties } from '../details/LegParties';
import type { PartyView } from '../legActions';
import {
  PARTIES_LOOKED_UP,
  PARTIES_LOOKUP,
  PARTIES_LOOKUP_NOTE,
} from '../partyLookupCopy';

const S = '0x' + 'aa'.repeat(32);
const R = '0x' + 'bb'.repeat(32);

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');

const render = (partyOf: (k: string | null) => PartyView) =>
  text(
    renderWithApp(
      h(LegParties, {
        senderEncryptionKey: S,
        receiverEncryptionKey: R,
        roles: ['sender'],
        partyOf,
        onRetryLookup: () => {},
        onLookUp: () => {},
      }),
    ),
  );

describe('LegParties', () => {
  it('offers the lookup, with what the node learns, until it is asked', () => {
    const t = render((k) =>
      k === null
        ? { kind: 'hidden' }
        : { kind: 'notLookedUp', encryptionKey: k },
    );
    expect(t).toContain(PARTIES_LOOKUP);
    expect(t).toContain(PARTIES_LOOKUP_NOTE);
    expect(t).not.toContain(PARTIES_LOOKED_UP);
  });

  it('says the lookup ran once every shown party is looked up', () => {
    const t = render((k) =>
      k === null
        ? { kind: 'hidden' }
        : {
            kind: 'known',
            encryptionKey: k,
            accountPublicKey: null,
            did: null,
          },
    );
    expect(t).not.toContain(PARTIES_LOOKUP);
    expect(t).toContain(PARTIES_LOOKED_UP);
  });
});
