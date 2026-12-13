import type { LegRefusalNotice } from '@/context/settlement/legRefusal';
import type { LegAffirmationStatus, SettlementRole } from '@/types/settlement';
import { Alert, Button, SimpleGrid, Text } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import { NOT_AFFIRMING_COPY } from '../legActionCopy';
import { revertLabel } from '../legActions';
import { InlineRejectConfirm } from './InlineRejectConfirm';
import type {
  LegAction,
  LegParty,
  PartyActionKind,
  PartyOffers,
} from './partyActions';
import {
  PARTY_ACTIONS,
  legActionId,
  offersSpendState,
  partyOffers,
} from './partyActions';

/** The settlement-wide status the leg actions read. */
export interface SettlementSummary {
  status: string;
  pendingAffirmations: number;
  pendingFinalizations: number;
}

/** A refused leg transaction, shown on its leg until another action starts there. */
export interface LegNotice {
  notice: LegRefusalNotice;
  /** Runs the same action again (a fresh proof), for `rebuild`. */
  retry: () => void;
}

/** What the details do when a leg action is chosen. */
export interface LegActionHandlers {
  /** Runs an action on the leg. */
  run: (legId: number, action: LegAction) => void;
  /** Opens the confirmation of a revert that rejects the whole transfer. */
  askReject: (legId: number, party: LegParty) => void;
  /** Closes that confirmation. */
  keep: () => void;
}

/**
 * A refused leg transaction ("Not completed"), with "Build a fresh proof" when a new proof can
 * succeed. Not decrypted data: shown also when a lock has cleared the leg's decrypted values.
 */
export function LegNoticeAlert({
  notice,
  disabled,
}: {
  notice: LegNotice;
  /** "Build a fresh proof" only. */
  disabled: boolean;
}) {
  return (
    <Alert
      icon={<IconAlertCircle size={16} />}
      color={notice.notice.effect === 'none' ? 'red' : 'yellow'}
      title="Not completed"
    >
      <Text size="sm">{notice.notice.message}</Text>
      {notice.notice.effect === 'rebuild' && (
        <Button
          variant="light"
          size="xs"
          mt="sm"
          disabled={disabled}
          onClick={notice.retry}
        >
          Build a fresh proof
        </Button>
      )}
    </Alert>
  );
}

/** One sender's or receiver's actions on a leg, in the order the details show them. */
export function PartyActions({
  party,
  legId,
  offers,
  actionLoading,
  disabled,
  confirmingReject,
  onRun,
  onAskReject,
  onKeep,
}: {
  party: LegParty;
  legId: number;
  offers: PartyOffers;
  /** The loading ID of the running action, if any. */
  actionLoading: string | null;
  /** Every button that spends the account's state. */
  disabled: boolean;
  /** The reject confirmation of this party is open on this leg. */
  confirmingReject: boolean;
  onRun: (kind: PartyActionKind) => void;
  onAskReject: () => void;
  onKeep: () => void;
}) {
  const style = PARTY_ACTIONS[party];
  const loading = (kind: PartyActionKind) =>
    actionLoading === style.actionId[kind](legId);

  const affirm = (
    <Button
      color={style.color}
      variant={offers.settlesNow ? 'light' : 'filled'}
      loading={loading('affirm')}
      disabled={disabled}
      onClick={() => onRun('affirm')}
      fullWidth
    >
      {style.affirmLabel}
    </Button>
  );
  const revertCopy = offers.revert && style.revertCopy[offers.revert];

  return (
    <>
      {offers.canAffirm &&
        (offers.settlesNow ? (
          <>
            <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
              <Button
                color={style.color}
                loading={loading('instant')}
                disabled={disabled}
                onClick={() => onRun('instant')}
              >
                Affirm and settle now
              </Button>
              {affirm}
            </SimpleGrid>
            <Text size="xs" c="dimmed">
              {style.instantCopy}
            </Text>
          </>
        ) : (
          affirm
        ))}

      {offers.revert && (
        <>
          <Button
            color={offers.revert === 'reject' ? 'red' : 'orange'}
            variant="light"
            loading={loading('revert')}
            disabled={disabled}
            onClick={() =>
              offers.revert === 'reject' ? onAskReject() : onRun('revert')
            }
            fullWidth
          >
            {revertLabel(party, offers.revert)}
          </Button>
          {revertCopy && (
            <Text size="xs" c="dimmed">
              {revertCopy}
            </Text>
          )}
        </>
      )}

      {confirmingReject && (
        <InlineRejectConfirm
          party={party}
          disabled={disabled}
          onConfirm={() => onRun('revert')}
          onKeep={onKeep}
        />
      )}

      {offers.canFinish && (
        <Button
          color={style.finish.color}
          variant={style.finish.variant}
          loading={loading('finish')}
          disabled={disabled}
          onClick={() => onRun('finish')}
          fullWidth
        >
          {style.finish.label}
        </Button>
      )}
    </>
  );
}

/** The inputs of `LegActions`. */
export interface LegActionsProps {
  legId: number;
  roles: readonly SettlementRole[];
  /** This account's mediator index on the leg (from the decryption), if it is one. */
  mediatorIndex: number | undefined;
  affirmStatus: LegAffirmationStatus | undefined;
  settlement: SettlementSummary | null;
  notice: LegNotice | undefined;
  /** The loading ID of the running action: while one runs, every action is disabled. */
  actionLoading: string | null;
  /** Why the account's state can't be spent now, if it can't. */
  stateBlockReason: string | undefined;
  /** The party whose reject confirmation is open on this leg. */
  confirmRejectParty: LegParty | undefined;
  handlers: LegActionHandlers;
}

/**
 * The actions of a decrypted leg: a refusal notice, the sender's and receiver's actions, the
 * mediator's, and why state-spending actions are blocked.
 */
export function LegActions({
  legId,
  roles,
  mediatorIndex,
  affirmStatus,
  settlement,
  notice,
  actionLoading,
  stateBlockReason,
  confirmRejectParty,
  handlers,
}: LegActionsProps) {
  const actionBusy = actionLoading !== null;
  const stateDisabled = !!stateBlockReason || actionBusy;
  const offersOf = (party: LegParty): PartyOffers | undefined =>
    roles.includes(party)
      ? partyOffers({
          settlementStatus: settlement?.status,
          pendingAffirmations: settlement?.pendingAffirmations,
          partyStatus: affirmStatus?.[party],
          senderStatus: affirmStatus?.sender,
        })
      : undefined;
  const sender = offersOf('sender');
  const receiver = offersOf('receiver');
  const mediatorStatus =
    mediatorIndex !== undefined
      ? affirmStatus?.mediators.get(mediatorIndex)
      : undefined;
  const mediatorCanAct =
    roles.includes('mediator') &&
    settlement?.status === 'Pending' &&
    mediatorStatus === 'Pending';
  const run = (action: LegAction) => handlers.run(legId, action);

  const party = (p: LegParty, offers: PartyOffers | undefined) =>
    offers && (
      <PartyActions
        party={p}
        legId={legId}
        offers={offers}
        actionLoading={actionLoading}
        disabled={stateDisabled}
        confirmingReject={confirmRejectParty === p}
        onRun={(kind) => run({ party: p, kind })}
        onAskReject={() => handlers.askReject(legId, p)}
        onKeep={handlers.keep}
      />
    );
  const mediatorButton = (accept: boolean) =>
    actionLoading === legActionId({ party: 'mediator', accept }, legId);

  return (
    <>
      {notice && <LegNoticeAlert notice={notice} disabled={stateDisabled} />}

      {party('sender', sender)}
      {party('receiver', receiver)}

      {(sender?.canAffirm || receiver?.canAffirm) && (
        <Text size="xs" c="dimmed">
          {NOT_AFFIRMING_COPY}
        </Text>
      )}

      {mediatorCanAct && (
        <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
          <Button
            color="red"
            variant="light"
            loading={mediatorButton(false)}
            disabled={actionBusy}
            onClick={() => run({ party: 'mediator', accept: false })}
          >
            Reject
          </Button>
          <Button
            color="blue"
            loading={mediatorButton(true)}
            disabled={actionBusy}
            onClick={() => run({ party: 'mediator', accept: true })}
          >
            Affirm as mediator
          </Button>
        </SimpleGrid>
      )}

      {stateBlockReason &&
        (offersSpendState(sender) || offersSpendState(receiver)) && (
          <Text size="xs" c="dimmed">
            {stateBlockReason}
          </Text>
        )}
    </>
  );
}
