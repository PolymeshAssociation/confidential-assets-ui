/**
 * Execute Instant Settlement Service
 *
 * Creates a settlement and settles it in one transaction,
 * `confidentialAssets.executeInstantSettlement`, when this device holds every party's keys.
 * Each leg's sender's balance goes down by its amount and its receiver's up, both counters
 * unchanged; every mediator accepts inside the bundle. Nothing follows: no affirmation, claim or
 * counter update.
 *
 * Library calls: `SettlementBuilder.build(submitter)` (`buildSettlementProof`), then per party
 * `instantSenderAffirmationProof(…, submitter)` / `instantReceiverAffirmationProof(…, submitter)`
 * and per mediator `mediatorAffirmationProof(…, true, …, submitter)`, bundled by
 * `InstantSettlementProofBuilder`. The keys stay in the worker, one account at a time
 * (`withKeys`); the bundle is assembled from proof hex, keyless.
 *
 * Every proof is bound to the account that signs the transaction, the `submitter`: "All proofs
 * in the instant settlement are verified with a context derived from the signing account, so
 * another account cannot extract and submit a subset of the batch" (the pallet's doc). A proof
 * built for another account, or lifted out and submitted alone, is refused with `InvalidProof`,
 * fee paid. So the submitter is told to refuse any other signer (`expectedSigner`). The browser
 * build of the library has no local verification of the bundle (`PolymeshSigner` is only in its
 * client build): the chain is the only check.
 *
 * One proof per account state: a bundle spends each `(account, asset)` state once
 * (`planInstantSettlement`, rule E4).
 *
 * Pending state, for every sender and receiver (`submitWithPendingStates`):
 *
 * | Moment | Written for every party |
 * |---|---|
 * | Before the wallet is asked | flagged `pendingUnknown` + `awaitingSignature`, with `pendingTx` |
 * | Signed, before sending | flagged `pendingUnknown`, with the era's end |
 * | Success | committed from its own `AccountStateUpdated` (`InstantSenderAffirmation` / `InstantReceiverAffirmation`, matched by leg); a party without its event stays flagged |
 * | Refused | every pending update discarded (shelved when seen before finality) |
 * | Unknown | every record stays flagged |
 *
 * A refusal in a block costs the fee and changes no balance.
 */

import {
  getAccountAssetState,
  saveAccountAssetState,
} from '@/services/storage/assetStorage';
import {
  findInstantAffirmationUpdates,
  instantUpdateOf,
  readAccountStateUpdates,
} from '@/services/transaction/events';
import {
  ChainRefusedError,
  TransactionOutcomeUnknownError,
  refusedDispatchError,
} from '@/services/transaction/outcome';
import type {
  SubmitTransaction,
  TransactionResult,
} from '@/services/transaction/types';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { PartyRole } from '@/types/roles';
import { errorText } from '@/utils/error';
import { hexByteLength, normalizeHexKey } from '@/utils/hex';
import type { ApiPromise } from '@polkadot/api';
import type { ChainRecord } from '../chainRecord';
import {
  envelopeOf,
  matchUpdateEvent,
  recordOf,
  settlementDetailsOf,
  stateUpdate,
} from '../chainRecord';
import type { DartApi, DartKeylessApi } from '../dartApi';
import type { PendingParty } from '../helpers';
import { submitWithPendingStates } from '../helpers';
import { queryNullifiersSpent } from '../nullifierSpent';
import { isNullifierUsedRefusal } from '../spendableState';
import { withStateLocks } from '../stateLock';
import { buildSettlementProof } from './buildSettlementProof';
import type { ISettlementLeg } from './createSettlement';
import {
  SettlementOutcomeUnknownError,
  extractSettlementId,
} from './createSettlement';
import type { PartySlot } from './instantPartySlots';
import {
  assertSlotsCurrent,
  buildInstantPartyProof,
  freeSlots,
  openPartySlots,
} from './instantPartySlots';
import type { InstantPlanKey } from './instantSettlementPlan';
import { planInstantSettlement } from './instantSettlementPlan';
import { InstantSettlementUnavailableError } from './instantSettlementUnavailable';
import { legCheck, legRef } from './settlementHelpers';

// ============================================================================
// Types
// ============================================================================

/** Runs `operation` with the keys of `accountPublicKey` unlocked. */
export type WithKeys = <T>(
  accountPublicKey: string,
  operation: (dart: DartApi) => Promise<T>,
) => Promise<T>;

export interface InstantSettlementLeg extends ISettlementLeg {
  /** The asset's current mediator account public keys (0x hex), from `confidentialAssets.keys`. */
  mediatorAccountKeys: string[];
}

export type InstantSettlementStep =
  | { phase: 'checking' }
  | { phase: 'settlementProof' }
  | { phase: 'unlocking'; accountPublicKey: string; index: number; of: number }
  | {
      phase: 'partyProof';
      accountPublicKey: string;
      legId: number;
      role: PartyRole | 'mediator';
    }
  | { phase: 'bundling'; proofs: number }
  | { phase: 'submitting' };

export interface ExecuteInstantSettlementParams {
  legs: InstantSettlementLeg[];
  memo?: string;
  /** SS58 address of the account that will sign. Every proof is built for it. */
  submitter: string;
  polkadotApi: ApiPromise;
  /** Builds the settlement proof, the paths and the bundle (no keys needed). */
  dart: DartKeylessApi;
  withKeys: WithKeys;
  /** Must sign with `submitter`; called with `expectedSigner: submitter`. */
  submitTransaction: SubmitTransaction;
  /** The account whose keys the worker holds now: asked first, to save a prompt. */
  preferFirst?: string | null;
  /** Reads a party's saved state. Defaults to `getAccountAssetState`. */
  readState?: (
    accountPublicKey: string,
    assetId: string,
  ) => AccountAssetStateRecord | null;
  /** Saves a party's state. Defaults to `saveAccountAssetState`. */
  persistState?: (record: AccountAssetStateRecord) => void;
  onProgress?: (step: InstantSettlementStep) => void;
}

export interface InstantPartyResult {
  accountPublicKey: string;
  assetId: string;
  legId: number;
  role: PartyRole;
  /** The record now in storage. */
  record: AccountAssetStateRecord;
  /** `committed`: its event was found and committed. `flagged`: left `pendingUnknown`. */
  status: 'committed' | 'flagged';
  /** The balance after the settlement (for a flagged party: of the state as kept). */
  balance: bigint;
  /** Public values: what the chain holds of this party's update. */
  nullifier: string;
  commitment?: string;
  leafIndex?: string;
}

export interface ExecuteInstantSettlementResult extends TransactionResult {
  settlementId: string;
  memo?: string;
  legCount: number;
  rootBlock: number;
  /** Size of the bundle in bytes. */
  proofBytes: number;
  /** The proofs in the bundle: two per leg, plus one per mediator acceptance. */
  proofCount: number;
  submitter: string;
  parties: InstantPartyResult[];
  /** The public record: the settlement, and one update per sender and receiver. */
  chainRecord: ChainRecord;
}

// ============================================================================
// Errors
// ============================================================================

export type { InstantSettlementUnavailableReason } from './instantSettlementUnavailable';
export { InstantSettlementUnavailableError };

/** The chain refused the bundle in a block. Every party's pending update was discarded. */
export class InstantSettlementRefusedError extends ChainRefusedError {
  readonly settlementRef: string;
  /** Parties flagged `stale` after a `NullifierAlreadyUsed` refusal. */
  readonly staleParties: { accountPublicKey: string; assetId: string }[];

  constructor(
    refusal: { section: string; name: string },
    settlementRef: string,
    staleParties: { accountPublicKey: string; assetId: string }[],
    cause: unknown,
  ) {
    super(errorText(cause), refusal, cause);
    this.name = 'InstantSettlementRefusedError';
    this.settlementRef = settlementRef;
    this.staleParties = staleParties;
  }
}

// ============================================================================
// Service
// ============================================================================

function hexOfKeys(leg: ISettlementLeg): {
  sender: string;
  receiver: string;
} {
  return {
    sender: leg.senderPublicKeys.toJs().accountPublicKey,
    receiver: leg.receiverPublicKeys.toJs().accountPublicKey,
  };
}

/** The keys in plan order, with `preferFirst` moved to the front. */
function keyOrder(
  keys: InstantPlanKey[],
  preferFirst: string | null | undefined,
): InstantPlanKey[] {
  if (!preferFirst) return keys;
  const first = normalizeHexKey(preferFirst);
  const i = keys.findIndex((k) => k.accountPublicKey === first);
  if (i <= 0) return keys;
  return [keys[i], ...keys.slice(0, i), ...keys.slice(i + 1)];
}

/**
 * Creates and settles a transfer in one `executeInstantSettlement` transaction.
 *
 * @returns once the transaction succeeded, each party `committed` or `flagged` (its event was
 *   missing or didn't match: the transfer is on chain, so the caller runs the state check)
 * @throws InstantSettlementUnavailableError before anything is built
 * @throws StateInUseError, StateNotSpendableError, StateStaleError before anything is built
 * @throws DartWasmError, PasswordEntryCancelledError while proofs are built: nothing persisted
 * @throws InstantSettlementRefusedError when the chain refused it in a block
 * @throws SettlementOutcomeUnknownError when it may or may not have landed
 * @throws the submission error when it was never sent (wallet refusal, `expectedSigner`)
 */
export async function executeInstantSettlement(
  params: ExecuteInstantSettlementParams,
): Promise<ExecuteInstantSettlementResult> {
  const {
    legs,
    memo,
    submitter,
    polkadotApi,
    dart,
    withKeys,
    submitTransaction,
    preferFirst,
    readState = getAccountAssetState,
    persistState = saveAccountAssetState,
    onProgress,
  } = params;

  if (legs.length === 0) throw new InstantSettlementUnavailableError('noLegs');
  if (!submitter) throw new InstantSettlementUnavailableError('noSigner');

  // 1. Plan: who owes which proof. Every key is taken as local here: `withKeys` finds them.
  const planLegs = legs.map((leg) => {
    const keys = hexOfKeys(leg);
    return {
      assetId: String(leg.assetState.assetId()),
      amount: BigInt(leg.amount),
      senderAccountKey: keys.sender,
      receiverAccountKey: keys.receiver,
      mediatorAccountKeys: leg.mediatorAccountKeys,
    };
  });
  const allKeys = new Set<string>();
  for (const l of planLegs) {
    allKeys.add(l.senderAccountKey);
    allKeys.add(l.receiverAccountKey);
    for (const m of l.mediatorAccountKeys) allKeys.add(m);
  }
  const planned = planInstantSettlement({
    legs: planLegs,
    localKeys: [...allKeys].map((k) => ({ name: k, accountPublicKey: k })),
    signerAddress: submitter,
  });
  if (!planned.ok) {
    const twice = planned.blockers.find((b) => b.reason === 'stateUsedTwice');
    throw new InstantSettlementUnavailableError(
      'stateUsedTwice',
      twice && twice.reason === 'stateUsedTwice'
        ? { legId: twice.legIds[1], accountPublicKey: twice.accountPublicKey }
        : {},
    );
  }
  const plan = planned.plan;
  const slotsPlanned = plan.keys.flatMap((k) =>
    k.states.map((s) => ({ ...s, accountPublicKey: k.accountPublicKey })),
  );

  // 2. Every party state is locked at once, before the first await.
  return withStateLocks(slotsPlanned, async () => {
    const slots: PartySlot[] = [];
    try {
      // 3. Read and guard, synchronously first.
      onProgress?.({ phase: 'checking' });
      slots.push(
        ...openPartySlots(
          slotsPlanned.map((s) => ({ ...s, amount: planLegs[s.legId].amount })),
          readState,
        ),
      );
      await assertSlotsCurrent(slots, { polkadotApi, persistState });

      // 4. The settlement proof, bound to the submitter. Nothing is on chain yet.
      onProgress?.({ phase: 'settlementProof' });
      const settlement = await buildSettlementProof({
        legs,
        memo,
        submitter,
        polkadotApi,
        dart,
      });
      const ref = settlement.settlementRef;

      // 5. Each key's proofs, one key unlocked at a time.
      const mediatorProofs: string[] = [];
      const ordered = keyOrder(plan.keys, preferFirst);
      for (const [index, key] of ordered.entries()) {
        onProgress?.({
          phase: 'unlocking',
          accountPublicKey: key.accountPublicKey,
          index: index + 1,
          of: ordered.length,
        });
        await withKeys(key.accountPublicKey, async (keyed) => {
          for (const s of key.states) {
            const slot = slots.find(
              (x) => x.legId === s.legId && x.role === s.role,
            )!;
            onProgress?.({
              phase: 'partyProof',
              accountPublicKey: key.accountPublicKey,
              legId: s.legId,
              role: s.role,
            });
            await buildInstantPartyProof({
              dart: keyed,
              polkadotApi,
              slot,
              ref,
              legBytes: settlement.legs[s.legId],
              submitter,
            });
          }
          for (const legId of key.mediates) {
            onProgress?.({
              phase: 'partyProof',
              accountPublicKey: key.accountPublicKey,
              legId,
              role: 'mediator',
            });
            const { proofHex } = await keyed.mediatorAffirmationProof({
              legRef: legRef(ref, legId),
              legBytes: settlement.legs[legId],
              accept: true,
              check: legCheck(planLegs[legId].assetId, planLegs[legId].amount),
              submitter,
            });
            mediatorProofs.push(proofHex);
          }
        });
      }

      // 6. The bundle.
      const proofOf = (role: PartyRole) =>
        slots.filter((s) => s.role === role).map((s) => s.proofHex!);
      const proofCount = slots.length + mediatorProofs.length;
      onProgress?.({ phase: 'bundling', proofs: proofCount });
      const bundle = await dart.instantSettlementProof({
        settlementProofHex: settlement.proofHex,
        senderProofs: proofOf('sender'),
        receiverProofs: proofOf('receiver'),
        mediatorProofs,
      });
      if (bundle.settlementRef !== ref) {
        throw new Error(
          'The bundle is for another settlement than the one built.',
        );
      }

      // 7. Submit, every party's pending update kept safe.
      onProgress?.({ phase: 'submitting' });
      const tx = polkadotApi.tx.confidentialAssets.executeInstantSettlement(
        bundle.proofHex,
      );
      const last = new Map<PartySlot, AccountAssetStateRecord>();
      const pending: PendingParty[] = slots.map((slot) => ({
        record: slot.record,
        state: slot.state,
        transition: slot.transition!,
        findUpdate: (events) =>
          instantUpdateOf(
            findInstantAffirmationUpdates(events, polkadotApi, ref),
            slot.role,
            slot.legId,
          ),
      }));
      const persistFor = (record: AccountAssetStateRecord) => {
        persistState(record);
        const slot = slots.find(
          (s) =>
            s.record.accountPublicKey === record.accountPublicKey &&
            s.record.assetId === record.assetId,
        );
        if (slot) last.set(slot, record);
      };

      let submitted: Awaited<ReturnType<typeof submitWithPendingStates>>;
      try {
        submitted = await submitWithPendingStates({
          parties: pending,
          persistState: persistFor,
          submit: ({ onSigned }) =>
            submitTransaction({
              tx,
              tag: 'confidentialAssets.executeInstantSettlement',
              onSigned,
              expectedSigner: submitter,
            }),
          polkadotApi,
        });
      } catch (err) {
        if (err instanceof TransactionOutcomeUnknownError) {
          throw new SettlementOutcomeUnknownError(ref, err);
        }
        const refusal = refusedDispatchError(err, polkadotApi);
        if (!refusal) throw err;
        const staleParties: { accountPublicKey: string; assetId: string }[] =
          [];
        if (isNullifierUsedRefusal(refusal)) {
          // The refusal doesn't say whose state was spent: ask the chain at its best block.
          try {
            const best = await polkadotApi.rpc.chain.getHeader();
            const spent = await queryNullifiersSpent({
              polkadotApi,
              nullifiers: slots.map((s) => s.nullifier),
              at: best.hash.toHex(),
            });
            for (const slot of slots) {
              const record = last.get(slot);
              if (!spent.get(slot.nullifier) || !record) continue;
              if (record.pendingUnknown) continue;
              persistState({ ...record, stale: true });
              staleParties.push({
                accountPublicKey: slot.accountPublicKey,
                assetId: slot.assetId,
              });
            }
          } catch {
            // Flag none: the state check after finality finds the spent state.
          }
        }
        throw new InstantSettlementRefusedError(
          refusal,
          ref,
          staleParties,
          err,
        );
      }

      // 8. Each party's outcome.
      const parties: InstantPartyResult[] = slots.map((slot, i) => {
        const settled = submitted.parties[i];
        const committed =
          settled.outcome.kind === 'success' && settled.error === undefined;
        return {
          accountPublicKey: slot.accountPublicKey,
          assetId: slot.assetId,
          legId: slot.legId,
          role: slot.role,
          record: settled.record,
          status: committed ? 'committed' : 'flagged',
          balance: slot.state.balance(),
          nullifier: slot.nullifier,
          ...(settled.outcome.kind === 'success'
            ? {
                commitment: settled.outcome.commitment,
                leafIndex: settled.outcome.leafIndex.toString(),
              }
            : {}),
        };
      });
      const { result } = submitted;
      const settlementId =
        extractSettlementId(result.events, polkadotApi) ?? ref;
      const stateEvents = readAccountStateUpdates(result.events, polkadotApi);
      const chainRecord = recordOf(
        envelopeOf('executeInstantSettlement', result, polkadotApi),
        { bytes: hexByteLength(bundle.proofHex), count: proofCount },
        slots.map((slot, i) =>
          stateUpdate({
            label: `Leg ID ${slot.legId}, ${slot.role}`,
            kind: slot.transition!.kind,
            publicValues: slot.publicValues,
            rootBlock: slot.transition!.rootBlock,
            legRef: { settlementId, legId: slot.legId },
            // A flagged party's update is not matched: its event was not committed.
            event:
              parties[i].status === 'committed' && slot.publicValues
                ? matchUpdateEvent(stateEvents, {
                    nullifier: slot.publicValues.nullifier,
                  })
                : null,
          }),
        ),
        {
          ...settlementDetailsOf(
            'executeInstantSettlement',
            result.events,
            polkadotApi,
            {
              settlementId,
              memo: settlement.memoText ?? null,
              rootBlock: settlement.rootBlock,
            },
          ),
          mediatorAcceptances: mediatorProofs.length,
        },
      );
      return {
        ...result,
        settlementId,
        chainRecord,
        memo: settlement.memoText,
        legCount: settlement.legCount,
        rootBlock: settlement.rootBlock,
        proofBytes: hexByteLength(bundle.proofHex),
        proofCount,
        submitter,
        parties,
      };
    } finally {
      freeSlots(slots);
    }
  });
}
