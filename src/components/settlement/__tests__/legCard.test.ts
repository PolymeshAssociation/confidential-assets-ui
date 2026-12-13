import { LEG_FROZEN_TEXT } from '@/components/asset-admin/assetAdminView';
import { renderWithApp } from '@/test/render';
import type { AssetDetails } from '@/types/asset';
import type { LegAffirmationStatus, SettlementRole } from '@/types/settlement';
import { Accordion } from '@mantine/core';
import { createElement as h } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { DecryptedLeg } from '../details/LegCard';
import { LegCard } from '../details/LegCard';
import { LegHeader } from '../details/LegHeader';
import type { PartyView } from '../legActions';

// "What the chain sees" reads the chain-record store, which has no server snapshot.
vi.mock('../LegChainView', () => ({ LegChainView: () => null }));

const ENC_S = '0x' + 'aa'.repeat(32);

const status = (mediators: number): LegAffirmationStatus => ({
  sender: 'Affirmed',
  receiver: 'Pending',
  mediators: new Map(
    Array.from({ length: mediators }, (_, i) => [i, 'Pending'] as const),
  ),
});

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');

describe('LegHeader', () => {
  const render = (p: Partial<Parameters<typeof LegHeader>[0]>) =>
    text(
      renderWithApp(
        h(LegHeader, {
          legId: 2,
          roles: [],
          failed: false,
          notInvolved: false,
          affirmStatus: undefined,
          ...p,
        }),
      ),
    );

  it('names the leg and the account roles in it', () => {
    const t = render({ roles: ['sender', 'auditor'] });
    expect(t).toContain('Leg 2');
    expect(t).toContain('You: Sender');
    expect(t).toContain('You: Auditor');
    expect(t).not.toContain('Failed');
  });

  it('marks a failed or not involved leg', () => {
    expect(render({ failed: true })).toContain('Failed');
    expect(render({ notInvolved: true })).toContain('Not involved');
  });

  it('labels one mediator "Mediator" and several by 1-based number', () => {
    const one = render({ affirmStatus: status(1) });
    expect(one).toContain('Sender');
    expect(one).toContain('Receiver');
    expect(one).toContain('Mediator');
    expect(one).not.toContain('Mediator 1');
    const two = render({ affirmStatus: status(2) });
    expect(two).toContain('Mediator 1');
    expect(two).toContain('Mediator 2');
  });
});

describe('LegCard', () => {
  const leg = (roles: SettlementRole[]): DecryptedLeg => ({
    details: {
      legId: 0,
      assetId: '12',
      amount: '1234',
      senderEncryptionKey: ENC_S,
      receiverEncryptionKey: null,
      roles,
    },
    roles,
  });
  const asset = {
    assetId: '12',
    name: 'Gold',
    symbol: 'GLD',
    decimals: 2,
  } as AssetDetails;
  const partyOf = (key: string | null): PartyView =>
    key === null ? { kind: 'hidden' } : { kind: 'loading', encryptionKey: key };

  const render = (p: Partial<Parameters<typeof LegCard>[0]>) =>
    text(
      renderWithApp(
        h(
          Accordion,
          { defaultValue: '0' },
          h(LegCard, {
            settlementId: '0x' + '12'.repeat(32),
            legId: 0,
            legCount: 1,
            settlement: {
              status: 'Pending',
              pendingAffirmations: 2,
              pendingFinalizations: 0,
            },
            memo: null,
            affirmStatus: status(0),
            encryptedLeg: undefined,
            decrypted: undefined,
            failedReason: undefined,
            notInvolved: false,
            isDecrypting: false,
            asset: undefined,
            frozen: false,
            partyOf,
            onRetryLookup: vi.fn(),
            onLookUpParties: vi.fn(),
            onViewAsset: vi.fn(),
            onRetryDecrypt: vi.fn(),
            actions: {
              mediatorIndex: undefined,
              notice: undefined,
              actionLoading: null,
              stateBlockReason: undefined,
              confirmRejectParty: undefined,
              handlers: { run: vi.fn(), askReject: vi.fn(), keep: vi.fn() },
            },
            ...p,
          }),
        ),
      ),
    );

  it('a decrypted leg: asset, amount, parties (a hidden one stays hidden) and its actions', () => {
    const t = render({ decrypted: leg(['receiver']), asset });
    expect(t).toContain('Gold');
    expect(t).toContain('ID: 12');
    expect(t).toContain('12.34');
    expect(t).toContain('GLD');
    expect(t).toContain('Looking up account…');
    expect(t).toContain('Hidden');
    expect(t).toContain('You');
    expect(t).toContain('Affirm as receiver');
    expect(t).not.toContain('auditor access');
    expect(t).not.toContain(LEG_FROZEN_TEXT);
  });

  it('raw units without the asset details; the frozen note when frozen', () => {
    const t = render({ decrypted: leg(['sender']), frozen: true });
    expect(t).toContain('Unknown asset');
    expect(t).toContain('raw units (asset decimals not loaded)');
    expect(t).toContain(LEG_FROZEN_TEXT);
  });

  it('an auditor only: the view-only note and no action', () => {
    const t = render({ decrypted: leg(['auditor']), asset });
    expect(t).toContain('You have auditor access to this leg (view only).');
    expect(t).not.toContain('Affirm as');
  });

  it('a failed leg: its reason, or the default, and the retry only with a key', () => {
    expect(render({ failedReason: 'Bad bounds' })).toContain('Bad bounds');
    expect(render({ failedReason: '' })).toContain(
      'Failed to decrypt this leg.',
    );
    expect(render({ failedReason: '' })).toContain('Retry decryption');
    expect(
      render({ failedReason: '', onRetryDecrypt: undefined }),
    ).not.toContain('Retry decryption');
  });

  it('a refusal stays when a lock has cleared the decrypted values: the notice and "Build a fresh proof"', () => {
    const notice = {
      notice: { effect: 'rebuild' as const, message: 'Refused by the chain' },
      retry: vi.fn(),
    };
    const actions = {
      mediatorIndex: undefined,
      notice,
      actionLoading: null,
      stateBlockReason: undefined,
      confirmRejectParty: undefined,
      handlers: { run: vi.fn(), askReject: vi.fn(), keep: vi.fn() },
    };
    // Decrypted: the notice once, above the actions.
    const shown = render({ decrypted: leg(['sender']), asset, actions });
    expect(shown.split('Not completed').length - 1).toBe(1);
    expect(shown).toContain('Build a fresh proof');
    // Cleared by a lock: no value, no action, the notice still there.
    const cleared = render({ decrypted: undefined, actions });
    expect(cleared).toContain('Not completed');
    expect(cleared).toContain('Refused by the chain');
    expect(cleared).toContain('Build a fresh proof');
    expect(cleared).not.toContain('Affirm as');
    expect(cleared).not.toContain('Gold');
  });

  it('a leg that does not involve the account says so', () => {
    expect(render({ notInvolved: true })).toContain(
      'You are not a party, mediator or auditor of this leg, so it is unreadable to you.',
    );
  });
});
