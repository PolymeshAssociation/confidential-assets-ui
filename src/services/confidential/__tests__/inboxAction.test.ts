import type { AffirmRole } from '@/types/roles';
import type { LegAffirmationStatus } from '@/types/settlement';
import { describe, expect, it } from 'vitest';
import type { PartyStatus } from '../inboxAction';
import {
  INBOX_ACTION_LABELS,
  inboxAction,
  partyStatusFromChain,
  partyStatusFromIndexer,
} from '../inboxAction';

describe('inboxAction', () => {
  it.each([
    ['Pending', 'sender', 'Pending', 'affirm-sender', 'Affirm as sender'],
    ['Pending', 'receiver', 'Pending', 'affirm-receiver', 'Affirm as receiver'],
    [
      'Pending',
      'mediator',
      'Pending',
      'affirm-mediator',
      'Accept or reject as mediator',
    ],
    ['Executed', 'receiver', 'Affirmed', 'claim', 'Claim'],
    [
      'Executed',
      'sender',
      'Affirmed',
      'update-counter',
      'Finish (update counter)',
    ],
    [
      'Rejected',
      'sender',
      'Affirmed',
      'revert-sender',
      'Take back your amount',
    ],
    [
      'Rejected',
      'receiver',
      'Affirmed',
      'revert-receiver',
      'Release your affirmation',
    ],
  ] as const)(
    '%s / %s / %s → %s',
    (settlementStatus, role, partyStatus, key, label) => {
      const action = inboxAction({ settlementStatus, role, partyStatus });
      expect(action).toBe(key);
      expect(
        INBOX_ACTION_LABELS[action as keyof typeof INBOX_ACTION_LABELS],
      ).toBe(label);
    },
  );

  it.each([
    ['Finalized', 'receiver', 'Affirmed'],
    ['Pending', 'sender', 'Affirmed'],
    ['Rejected', 'sender', 'Reverted'],
    ['Executed', 'mediator', 'Affirmed'],
    ['Executed', 'receiver', 'Finalized'],
  ] as [string, AffirmRole, PartyStatus][])(
    '%s / %s / %s → none',
    (settlementStatus, role, partyStatus) => {
      expect(inboxAction({ settlementStatus, role, partyStatus })).toBe('none');
    },
  );
});

describe('party status adapters', () => {
  const rows = [
    { party: 'Receiver' as const, keyIndex: null, status: 'Affirmed' },
    { party: 'Mediator' as const, keyIndex: 1, status: 'Affirmed' },
  ];

  it('reads no indexer row as Pending, and matches a mediator by index', () => {
    expect(partyStatusFromIndexer(rows, 'sender')).toBe('Pending');
    expect(partyStatusFromIndexer(rows, 'receiver')).toBe('Affirmed');
    expect(partyStatusFromIndexer(rows, 'mediator', 1)).toBe('Affirmed');
    expect(partyStatusFromIndexer(rows, 'mediator', 0)).toBe('Pending');
    // Mediator 0 still owes its affirmation although mediator 1 gave one.
    expect(
      inboxAction({
        settlementStatus: 'Pending',
        role: 'mediator',
        partyStatus: partyStatusFromIndexer(rows, 'mediator', 0),
      }),
    ).toBe('affirm-mediator');
  });

  it("reads the chain's statuses", () => {
    const chain: LegAffirmationStatus = {
      sender: 'Affirmed',
      receiver: 'Pending',
      mediators: new Map([[0, 'Affirmed']]),
    };
    expect(partyStatusFromChain(chain, 'sender')).toBe('Affirmed');
    expect(partyStatusFromChain(chain, 'receiver')).toBe('Pending');
    expect(partyStatusFromChain(chain, 'mediator', 0)).toBe('Affirmed');
    expect(partyStatusFromChain(chain, 'mediator', 1)).toBe('Pending');
  });
});
