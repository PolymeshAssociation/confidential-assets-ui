/**
 * Chain checks before an instant affirmation or a revert
 *
 * Both are leg proofs that the chain accepts only in one state of the settlement, and a refusal
 * still costs the fee. These checks read that state first, so that a proof the chain would
 * refuse is never built or sent. They are a fee-saving snapshot at the best head, not a safety
 * check: the chain decides, and its refusals stay possible (a party can act between the check
 * and inclusion).
 *
 * - An instant affirmation (`confidentialAssets.instantSenderAffirmation` /
 *   `instantReceiverAffirmation`) is accepted only as the settlement's last pending
 *   affirmation, and executes the settlement in the same transaction. Checked as the library's
 *   example does (`examples/node-example-instant-and-revert.js`): `settlementState` is
 *   `Pending`, this party's `legAffirmationStatus` is `Pending`, and
 *   `settlementPendingAffirmations` is 1.
 * - A revert (`confidentialAssets.senderRevertAffirmation` / `receiverRevertAffirmation`) is
 *   accepted only if this account has affirmed the leg, and only while the settlement is
 *   pending or after it was rejected (dart-wasm README "Revert refusals").
 *
 * The deciders are pure; the queries read the three storage values at one block.
 */

import type { LegParty } from '@/types/roles';
import type { LegStatus } from '@/types/settlement';
import type { ApiPromise } from '@polkadot/api';
import { apiAtBest } from '../chainBlock';

/** The party of an instant affirmation. */
export type InstantParty = LegParty;

/** The chain state an instant affirmation or a revert depends on, read at one block. */
export interface LegChainFacts {
  /** `settlementState(ref)`; undefined when absent. */
  settlementStatus: string | undefined;
  /** `settlementPendingAffirmations(ref)`. */
  pendingAffirmations: number;
  /** `legAffirmationStatus(ref, legId, party)`; undefined when absent. */
  partyStatus: LegStatus | undefined;
}

export type InstantUnavailableReason =
  | 'notPending'
  | 'othersPending'
  | 'alreadyAffirmed';

export type RevertUnavailableReason =
  | 'tooLate'
  | 'notAffirmed'
  | 'alreadyFinal';

const INSTANT_MESSAGES: Record<InstantUnavailableReason, string> = {
  othersPending:
    "Other parties still have to affirm this transfer, so it can't be settled in one step yet. Affirm the ordinary way instead.",
  notPending: 'This transfer is no longer pending.',
  alreadyAffirmed: 'This account has already affirmed this leg.',
};

const REVERT_MESSAGES: Record<RevertUnavailableReason, string> = {
  tooLate:
    "This transfer has executed or is already finalized, so the affirmation can't be taken back.",
  notAffirmed:
    'This account has not affirmed this leg, so there is nothing to take back.',
  alreadyFinal: 'This leg is already finished for this account.',
};

/** Thrown before an instant affirmation is built that the chain would refuse. Nothing was sent. */
export class InstantAffirmationUnavailableError extends Error {
  readonly reason: InstantUnavailableReason;
  readonly facts: LegChainFacts;

  constructor(reason: InstantUnavailableReason, facts: LegChainFacts) {
    super(INSTANT_MESSAGES[reason]);
    this.name = 'InstantAffirmationUnavailableError';
    this.reason = reason;
    this.facts = facts;
  }
}

/** Thrown before a revert is built that the chain would refuse. Nothing was sent. */
export class RevertUnavailableError extends Error {
  readonly party: LegParty;
  readonly reason: RevertUnavailableReason;

  constructor(party: LegParty, reason: RevertUnavailableReason) {
    super(REVERT_MESSAGES[reason]);
    this.name = 'RevertUnavailableError';
    this.party = party;
    this.reason = reason;
  }
}

/**
 * Pure. undefined = an instant affirmation by this party can be the settlement's last one.
 * A missing party status is not affirmable, as in the library's example.
 */
export function instantUnavailableReason(
  facts: LegChainFacts,
): InstantUnavailableReason | undefined {
  if (facts.settlementStatus !== 'Pending') return 'notPending';
  if (facts.partyStatus !== 'Pending') return 'alreadyAffirmed';
  if (facts.pendingAffirmations !== 1) return 'othersPending';
  return undefined;
}

/** Pure. undefined = the party can revert its affirmation of the leg. */
export function revertUnavailableReason(
  facts: Omit<LegChainFacts, 'pendingAffirmations'>,
): RevertUnavailableReason | undefined {
  if (
    facts.settlementStatus !== 'Pending' &&
    facts.settlementStatus !== 'Rejected'
  ) {
    return 'tooLate';
  }
  if (facts.partyStatus === 'Finalized') return 'alreadyFinal';
  if (facts.partyStatus !== 'Affirmed') return 'notAffirmed';
  return undefined;
}

/**
 * The settlement status, its pending affirmation count and this party's status for the leg,
 * read at one block (the best head).
 * @throws the chain error
 */
export async function queryLegChainFacts(
  polkadotApi: ApiPromise,
  settlementId: string,
  legId: number,
  party: LegParty,
): Promise<LegChainFacts> {
  const { at } = await apiAtBest(polkadotApi);
  const [state, pending, status] = await Promise.all([
    at.query.confidentialAssets.settlementState(settlementId),
    at.query.confidentialAssets.settlementPendingAffirmations(settlementId),
    at.query.confidentialAssets.legAffirmationStatus(
      settlementId,
      legId,
      party,
    ),
  ]);
  return {
    settlementStatus: state.isSome ? state.unwrap().type : undefined,
    pendingAffirmations: pending.toNumber(),
    partyStatus: status.isSome ? status.unwrap().type : undefined,
  };
}

/** Whether an instant affirmation by `party` can be the last one, with the facts read. */
export async function queryInstantAffirmability(
  polkadotApi: ApiPromise,
  settlementId: string,
  legId: number,
  party: InstantParty,
): Promise<{
  ok: boolean;
  reason?: InstantUnavailableReason;
  facts: LegChainFacts;
}> {
  const facts = await queryLegChainFacts(
    polkadotApi,
    settlementId,
    legId,
    party,
  );
  const reason = instantUnavailableReason(facts);
  return reason ? { ok: false, reason, facts } : { ok: true, facts };
}

/**
 * @throws InstantAffirmationUnavailableError if the chain would refuse the instant affirmation
 * @throws the chain error if the facts can't be read
 */
export async function assertInstantAffirmable(
  polkadotApi: ApiPromise,
  settlementId: string,
  legId: number,
  party: InstantParty,
): Promise<void> {
  const { reason, facts } = await queryInstantAffirmability(
    polkadotApi,
    settlementId,
    legId,
    party,
  );
  if (reason) throw new InstantAffirmationUnavailableError(reason, facts);
}

/**
 * @throws RevertUnavailableError if the chain would refuse the revert
 * @throws the chain error if the facts can't be read
 */
export async function assertRevertable(
  polkadotApi: ApiPromise,
  settlementId: string,
  legId: number,
  party: LegParty,
): Promise<void> {
  const facts = await queryLegChainFacts(
    polkadotApi,
    settlementId,
    legId,
    party,
  );
  const reason = revertUnavailableReason(facts);
  if (reason) throw new RevertUnavailableError(party, reason);
}
