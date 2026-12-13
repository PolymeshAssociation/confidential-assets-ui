/**
 * `useLegParties`: a key read from a decrypted leg goes to the node only after the user's click
 * (`lookUp`); a stored key without a known identity and a public key go at once; the keys asked
 * about are forgotten once no decrypted key is shown.
 */

import { createHostlessRoot } from '@/test/hostlessRoot';
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLegParties } from '../useLegParties';

const SENDER = '0x' + 'aa'.repeat(32);
const RECEIVER = '0x' + 'bb'.repeat(32);
const MEDIATOR = '0x' + 'cc'.repeat(32);
const MINE = '0x' + 'dd'.repeat(32);

/** The keys each render asked `usePartyAccounts` to look up. */
const asked = vi.hoisted(() => ({ keys: [] as string[] }));
vi.mock('@/hooks/usePartyAccounts', () => ({
  usePartyAccounts: (keys: readonly string[]) => {
    asked.keys = [...keys];
    return { lookups: new Map(), retry: () => {} };
  },
}));
vi.mock('@/hooks/useConfidentialKey', () => ({
  useConfidentialKey: () => ({
    keys: [
      {
        alias: 'Mine',
        publicKey: '0x' + '01'.repeat(32),
        encryptionPublicKey: MINE,
        registeredDid: undefined,
      },
    ],
  }),
}));

type Out = ReturnType<typeof useLegParties>;

describe('useLegParties', () => {
  let root: Awaited<ReturnType<typeof createHostlessRoot>>;
  let out: Out;
  const render = (decrypted: (string | null)[], publicKeys: string[] = []) =>
    root.render(
      h(() => {
        out = useLegParties(decrypted, publicKeys);
        return null;
      }),
    );

  beforeEach(async () => {
    asked.keys = [];
    root = await createHostlessRoot();
  });
  afterEach(async () => {
    await root.unmount();
    vi.unstubAllGlobals();
  });

  it('sends decrypted keys only after lookUp; public and own keys at once', async () => {
    await render([SENDER, RECEIVER, MINE], [MEDIATOR]);
    expect(asked.keys).not.toContain(SENDER);
    expect(asked.keys).not.toContain(RECEIVER);
    expect(asked.keys).toEqual(expect.arrayContaining([MINE, MEDIATOR]));
    expect(out.partyOf(SENDER)).toEqual({
      kind: 'notLookedUp',
      encryptionKey: SENDER,
    });

    await act(async () => out.lookUp([SENDER, null]));
    expect(asked.keys).toContain(SENDER);
    expect(asked.keys).not.toContain(RECEIVER);
    expect(out.partyOf(SENDER).kind).toBe('loading');
  });

  it('forgets the keys asked about once no decrypted key is shown', async () => {
    await render([SENDER]);
    await act(async () => out.lookUp([SENDER]));
    expect(asked.keys).toContain(SENDER);
    // A lock clears the legs.
    await render([]);
    await render([SENDER]);
    expect(asked.keys).not.toContain(SENDER);
    expect(out.partyOf(SENDER).kind).toBe('notLookedUp');
  });
});
