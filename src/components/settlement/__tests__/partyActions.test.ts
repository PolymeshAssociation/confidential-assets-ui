import type { LegRefusalEffect } from '@/context/settlement/legRefusal';
import { renderWithApp } from '@/test/render';
import type { LegAffirmationStatus, LegStatus } from '@/types/settlement';
import { createElement as h } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { LegActionHandlers, LegNotice } from '../details/LegActions';
import { LegActions, PartyActions } from '../details/LegActions';
import type { LegParty, PartyOffers } from '../details/partyActions';
import {
  legActionId,
  offersSpendState,
  partyOffers,
} from '../details/partyActions';
import {
  INSTANT_RECEIVER_COPY,
  INSTANT_SENDER_COPY,
  NOT_AFFIRMING_COPY,
  RECEIVER_REJECT_COPY,
  RECEIVER_RELEASE_COPY,
  SENDER_CANCEL_COPY,
} from '../legActionCopy';

const CONFIRM_TITLE = 'Reject the whole transfer? No leg of it will execute.';

interface RenderedButton {
  label: string;
  disabled: boolean;
  loading: boolean;
}

/** The buttons of rendered HTML, in order: label, disabled, loading. */
function buttons(html: string): RenderedButton[] {
  return [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map(
    ([, attrs, inner]) => ({
      label: inner
        .replace(/<[^>]+>/g, '')
        .replace(/&quot;/g, '"')
        .trim(),
      disabled: /\sdisabled=""/.test(attrs),
      loading: /\sdata-loading="true"/.test(attrs),
    }),
  );
}

const labels = (html: string) => buttons(html).map((b) => b.label);

/** The text of rendered HTML, entities decoded, for copy checks. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

const offers = (o: Partial<PartyOffers>): PartyOffers => ({
  canAffirm: false,
  settlesNow: false,
  revert: undefined,
  canFinish: false,
  ...o,
});

function renderParty(
  party: LegParty,
  o: Partial<PartyOffers>,
  extra: {
    disabled?: boolean;
    actionLoading?: string | null;
    confirmingReject?: boolean;
  } = {},
) {
  return renderWithApp(
    h(PartyActions, {
      party,
      legId: 3,
      offers: offers(o),
      actionLoading: extra.actionLoading ?? null,
      disabled: extra.disabled ?? false,
      confirmingReject: extra.confirmingReject ?? false,
      onRun: vi.fn(),
      onAskReject: vi.fn(),
      onKeep: vi.fn(),
    }),
  );
}

describe('partyOffers', () => {
  const base = {
    settlementStatus: 'Pending',
    pendingAffirmations: 3,
    partyStatus: 'Pending' as LegStatus,
    senderStatus: 'Pending' as LegStatus,
  };

  it('affirms a pending leg of a pending settlement; settles now on the last affirmation', () => {
    expect(partyOffers(base)).toEqual({
      canAffirm: true,
      settlesNow: false,
      revert: undefined,
      canFinish: false,
    });
    expect(partyOffers({ ...base, pendingAffirmations: 1 })).toMatchObject({
      canAffirm: true,
      settlesNow: true,
    });
  });

  it('does not let a receiver affirm once the sender rejected', () => {
    expect(partyOffers({ ...base, senderStatus: 'Rejected' }).canAffirm).toBe(
      false,
    );
  });

  it('offers the revert of an affirmed party (reject when pending, release when rejected)', () => {
    const affirmed = { ...base, partyStatus: 'Affirmed' as LegStatus };
    expect(partyOffers(affirmed)).toEqual({
      canAffirm: false,
      settlesNow: false,
      revert: 'reject',
      canFinish: false,
    });
    expect(
      partyOffers({ ...affirmed, settlementStatus: 'Rejected' }).revert,
    ).toBe('release');
  });

  it('finishes an affirmed leg of an executed settlement, and nothing after that', () => {
    expect(
      partyOffers({
        ...base,
        partyStatus: 'Affirmed',
        settlementStatus: 'Executed',
      }),
    ).toEqual({
      canAffirm: false,
      settlesNow: false,
      revert: undefined,
      canFinish: true,
    });
    for (const settlementStatus of ['Executed', 'Rejected', 'Finalized']) {
      expect(
        partyOffers({ ...base, partyStatus: 'Finalized', settlementStatus }),
      ).toEqual(offers({}));
    }
  });

  it('spends state for every offer, not for none', () => {
    expect(offersSpendState(undefined)).toBe(false);
    expect(offersSpendState(offers({}))).toBe(false);
    expect(offersSpendState(offers({ canAffirm: true }))).toBe(true);
    expect(offersSpendState(offers({ revert: 'release' }))).toBe(true);
    expect(offersSpendState(offers({ canFinish: true }))).toBe(true);
  });

  it('keeps the loading IDs of every action', () => {
    expect(legActionId({ party: 'sender', kind: 'affirm' }, 2)).toBe(
      'sender-2',
    );
    expect(legActionId({ party: 'sender', kind: 'instant' }, 2)).toBe(
      'instant-sender-2',
    );
    expect(legActionId({ party: 'sender', kind: 'revert' }, 2)).toBe(
      'revert-2',
    );
    expect(legActionId({ party: 'sender', kind: 'finish' }, 2)).toBe(
      'update-2',
    );
    expect(legActionId({ party: 'receiver', kind: 'affirm' }, 2)).toBe(
      'receiver-2',
    );
    expect(legActionId({ party: 'receiver', kind: 'instant' }, 2)).toBe(
      'instant-receiver-2',
    );
    expect(legActionId({ party: 'receiver', kind: 'revert' }, 2)).toBe(
      'receiver-revert-2',
    );
    expect(legActionId({ party: 'receiver', kind: 'finish' }, 2)).toBe(
      'claim-2',
    );
    expect(legActionId({ party: 'mediator', accept: true }, 2)).toBe(
      'mediator-affirm-2',
    );
    expect(legActionId({ party: 'mediator', accept: false }, 2)).toBe(
      'mediator-reject-2',
    );
  });
});

describe('PartyActions', () => {
  it('shows nothing without an offer', () => {
    expect(buttons(renderParty('sender', {}))).toEqual([]);
    expect(buttons(renderParty('receiver', {}))).toEqual([]);
  });

  it('affirm: one filled button per party, enabled', () => {
    expect(buttons(renderParty('sender', { canAffirm: true }))).toEqual([
      { label: 'Affirm as sender', disabled: false, loading: false },
    ]);
    expect(buttons(renderParty('receiver', { canAffirm: true }))).toEqual([
      { label: 'Affirm as receiver', disabled: false, loading: false },
    ]);
  });

  it('settle now: "Affirm and settle now" first, the plain affirm beside it, and the copy', () => {
    const sender = renderParty('sender', { canAffirm: true, settlesNow: true });
    expect(labels(sender)).toEqual([
      'Affirm and settle now',
      'Affirm as sender',
    ]);
    expect(text(sender)).toContain(INSTANT_SENDER_COPY);
    const receiver = renderParty('receiver', {
      canAffirm: true,
      settlesNow: true,
    });
    expect(labels(receiver)).toEqual([
      'Affirm and settle now',
      'Affirm as receiver',
    ]);
    expect(text(receiver)).toContain(INSTANT_RECEIVER_COPY);
  });

  it('reject: the sender cancels, the receiver rejects, each with its copy', () => {
    const sender = renderParty('sender', { revert: 'reject' });
    expect(labels(sender)).toEqual(['Cancel transfer']);
    expect(text(sender)).toContain(SENDER_CANCEL_COPY);
    const receiver = renderParty('receiver', { revert: 'reject' });
    expect(labels(receiver)).toEqual(['Reject transfer']);
    expect(text(receiver)).toContain(RECEIVER_REJECT_COPY);
  });

  it('release: the sender reverts (no copy), the receiver releases (with copy)', () => {
    const sender = renderParty('sender', { revert: 'release' });
    expect(labels(sender)).toEqual(['Revert affirmation']);
    expect(text(sender)).not.toContain(SENDER_CANCEL_COPY);
    const receiver = renderParty('receiver', { revert: 'release' });
    expect(labels(receiver)).toEqual(['Release affirmation']);
    expect(text(receiver)).toContain(RECEIVER_RELEASE_COPY);
  });

  it('finish: the sender updates the counter, the receiver claims', () => {
    expect(labels(renderParty('sender', { canFinish: true }))).toEqual([
      'Update transaction counter',
    ]);
    expect(labels(renderParty('receiver', { canFinish: true }))).toEqual([
      'Claim assets',
    ]);
  });

  it('disables every button while state is blocked or an action runs', () => {
    for (const o of [
      { canAffirm: true, settlesNow: true },
      { revert: 'reject' as const },
      { canFinish: true },
    ]) {
      for (const party of ['sender', 'receiver'] as const) {
        const all = buttons(renderParty(party, o, { disabled: true }));
        expect(all.length).toBeGreaterThan(0);
        expect(all.every((b) => b.disabled)).toBe(true);
      }
    }
  });

  it('shows the running action as loading', () => {
    const html = renderParty(
      'receiver',
      { canAffirm: true, settlesNow: true },
      { actionLoading: 'instant-receiver-3', disabled: true },
    );
    expect(buttons(html).map((b) => [b.label, b.loading])).toEqual([
      ['Affirm and settle now', true],
      ['Affirm as receiver', false],
    ]);
  });

  it('the reject confirmation follows the revert; "Keep it" stays enabled', () => {
    const html = renderParty(
      'sender',
      { revert: 'reject' },
      { confirmingReject: true, disabled: true },
    );
    expect(text(html)).toContain(CONFIRM_TITLE);
    expect(buttons(html)).toEqual([
      { label: 'Cancel transfer', disabled: true, loading: false },
      { label: 'Cancel transfer', disabled: true, loading: false },
      { label: 'Keep it', disabled: false, loading: false },
    ]);
    expect(
      labels(
        renderParty(
          'receiver',
          { revert: 'reject' },
          { confirmingReject: true },
        ),
      ),
    ).toEqual(['Reject transfer', 'Reject transfer', 'Keep it']);
  });
});

describe('LegActions', () => {
  const handlers: LegActionHandlers = {
    run: vi.fn(),
    askReject: vi.fn(),
    keep: vi.fn(),
  };
  const status = (
    sender: LegStatus,
    receiver: LegStatus,
    mediator?: LegStatus,
  ): LegAffirmationStatus => ({
    sender,
    receiver,
    mediators: new Map(mediator ? [[0, mediator]] : []),
  });
  const render = (p: Partial<Parameters<typeof LegActions>[0]>) =>
    renderWithApp(
      h(LegActions, {
        legId: 0,
        roles: [],
        mediatorIndex: undefined,
        affirmStatus: status('Pending', 'Pending', 'Pending'),
        settlement: {
          status: 'Pending',
          pendingAffirmations: 3,
          pendingFinalizations: 0,
        },
        notice: undefined,
        actionLoading: null,
        stateBlockReason: undefined,
        confirmRejectParty: undefined,
        handlers,
        ...p,
      }),
    );

  it('a sender or receiver who can affirm also reads how to refuse', () => {
    const html = render({ roles: ['receiver'] });
    expect(labels(html)).toEqual(['Affirm as receiver']);
    expect(text(html)).toContain(NOT_AFFIRMING_COPY);
    expect(text(render({ roles: ['auditor'] }))).not.toContain(
      NOT_AFFIRMING_COPY,
    );
  });

  it('a receiver cannot affirm after the sender rejected', () => {
    expect(
      labels(
        render({
          roles: ['receiver'],
          affirmStatus: status('Rejected', 'Pending'),
        }),
      ),
    ).toEqual([]);
  });

  it('a party in both roles sees the sender actions, then the receiver actions', () => {
    const html = render({ roles: ['sender', 'receiver'] });
    expect(labels(html)).toEqual(['Affirm as sender', 'Affirm as receiver']);
  });

  it('a mediator rejects or affirms on a pending leg; busy disables, a state block does not', () => {
    const p = {
      roles: ['mediator' as const],
      mediatorIndex: 0,
      stateBlockReason: 'blocked',
    };
    expect(buttons(render(p))).toEqual([
      { label: 'Reject', disabled: false, loading: false },
      { label: 'Affirm as mediator', disabled: false, loading: false },
    ]);
    expect(text(render(p))).not.toContain('blocked');
    expect(
      buttons(render({ ...p, actionLoading: 'mediator-affirm-0' })),
    ).toEqual([
      { label: 'Reject', disabled: true, loading: false },
      { label: 'Affirm as mediator', disabled: true, loading: true },
    ]);
    // Not without its index, nor once it answered.
    expect(labels(render({ ...p, mediatorIndex: undefined }))).toEqual([]);
    expect(
      labels(
        render({
          ...p,
          affirmStatus: status('Pending', 'Pending', 'Affirmed'),
        }),
      ),
    ).toEqual([]);
  });

  it('a state block disables the sender and receiver actions and says why', () => {
    const html = render({
      roles: ['sender'],
      stateBlockReason: 'The state is in use',
    });
    expect(buttons(html)).toEqual([
      { label: 'Affirm as sender', disabled: true, loading: false },
    ]);
    expect(text(html)).toContain('The state is in use');
    expect(
      text(
        render({ roles: ['auditor'], stateBlockReason: 'The state is in use' }),
      ),
    ).not.toContain('The state is in use');
  });

  it('a refusal notice comes first; "Build a fresh proof" only for a rebuild', () => {
    const notice = (effect: LegRefusalEffect): LegNotice => ({
      notice: { effect, message: 'Refused by the chain' },
      retry: vi.fn(),
    });
    const rebuild = render({
      roles: ['sender'],
      notice: notice('rebuild'),
    });
    expect(text(rebuild)).toContain('Not completed');
    expect(labels(rebuild)).toEqual([
      'Build a fresh proof',
      'Affirm as sender',
    ]);
    expect(
      labels(render({ roles: ['sender'], notice: notice('none') })),
    ).toEqual(['Affirm as sender']);
  });

  it('executed: the sender updates its counter, the receiver claims', () => {
    const settlement = {
      status: 'Executed',
      pendingAffirmations: 0,
      pendingFinalizations: 2,
    };
    const affirmStatus = status('Affirmed', 'Affirmed');
    expect(
      labels(render({ roles: ['sender'], settlement, affirmStatus })),
    ).toEqual(['Update transaction counter']);
    expect(
      labels(render({ roles: ['receiver'], settlement, affirmStatus })),
    ).toEqual(['Claim assets']);
  });
});
