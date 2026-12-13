/**
 * What, if anything, a party owes a leg: a hint for the transfer list. Pure.
 *
 * The buttons in the details modal still come from the chain (`legActions.ts`); this only says
 * which records to look at first. The table is the settlement life cycle of the confidential
 * assets pallet: affirm while `Pending`; once `Executed` the receiver claims and the sender
 * updates its counter; once `Rejected` an affirmed party reverts its affirmation.
 */

import type { IndexedAffirmation } from '@/services/indexer';
import type { AffirmRole } from '@/types/roles';
import type { LegAffirmationStatus } from '@/types/settlement';

/** A party's status: the chain's (`Pending` when no affirmation is stored) or the indexer's. */
export type PartyStatus =
  | 'Pending'
  | 'Affirmed'
  | 'Rejected'
  | 'Finalized'
  | 'Reverted';

export type InboxActionKey =
  | 'affirm-sender'
  | 'affirm-receiver'
  | 'affirm-mediator'
  | 'claim'
  | 'update-counter'
  | 'revert-sender'
  | 'revert-receiver'
  | 'none';

export const INBOX_ACTION_LABELS: Record<
  Exclude<InboxActionKey, 'none'>,
  string
> = {
  'affirm-sender': 'Affirm as sender',
  'affirm-receiver': 'Affirm as receiver',
  'affirm-mediator': 'Accept or reject as mediator',
  claim: 'Claim',
  'update-counter': 'Finish (update counter)',
  'revert-sender': 'Take back your amount',
  'revert-receiver': 'Release your affirmation',
};

export function inboxAction({
  settlementStatus,
  role,
  partyStatus,
}: {
  settlementStatus: string;
  role: AffirmRole;
  partyStatus: PartyStatus;
}): InboxActionKey {
  switch (settlementStatus) {
    case 'Pending':
      if (partyStatus !== 'Pending') return 'none';
      return role === 'sender'
        ? 'affirm-sender'
        : role === 'receiver'
          ? 'affirm-receiver'
          : 'affirm-mediator';
    case 'Executed':
      if (partyStatus !== 'Affirmed') return 'none';
      if (role === 'receiver') return 'claim';
      if (role === 'sender') return 'update-counter';
      return 'none';
    case 'Rejected':
      if (partyStatus !== 'Affirmed') return 'none';
      if (role === 'sender') return 'revert-sender';
      if (role === 'receiver') return 'revert-receiver';
      return 'none';
    default:
      return 'none';
  }
}

const PARTY_STATUSES: ReadonlySet<string> = new Set([
  'Affirmed',
  'Rejected',
  'Finalized',
  'Reverted',
]);

/**
 * A party's status from the indexer's affirmation rows: no row is `Pending` (the indexer keeps
 * no row for a party that has not affirmed); a mediator is matched by its index.
 */
export function partyStatusFromIndexer(
  rows: readonly IndexedAffirmation[],
  role: AffirmRole,
  mediatorIndex?: number,
): PartyStatus {
  const row = rows.find((r) =>
    role === 'mediator'
      ? r.party === 'Mediator' && r.keyIndex === (mediatorIndex ?? -1)
      : r.party === (role === 'sender' ? 'Sender' : 'Receiver'),
  );
  if (!row) return 'Pending';
  return PARTY_STATUSES.has(row.status)
    ? (row.status as PartyStatus)
    : 'Pending';
}

/** A party's status from the chain's `legAffirmationStatus` (as the details page reads it). */
export function partyStatusFromChain(
  status: LegAffirmationStatus,
  role: AffirmRole,
  mediatorIndex?: number,
): PartyStatus {
  if (role === 'sender') return status.sender;
  if (role === 'receiver') return status.receiver;
  return (
    (mediatorIndex !== undefined
      ? status.mediators.get(mediatorIndex)
      : undefined) ?? 'Pending'
  );
}

/** The first action a found leg asks of the account, over its roles. */
export function firstInboxAction(
  settlementStatus: string,
  roles: readonly AffirmRole[],
  statusOf: (role: AffirmRole) => PartyStatus,
): InboxActionKey {
  for (const role of roles) {
    const action = inboxAction({
      settlementStatus,
      role,
      partyStatus: statusOf(role),
    });
    if (action !== 'none') return action;
  }
  return 'none';
}
