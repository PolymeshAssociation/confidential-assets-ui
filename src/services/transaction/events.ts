/**
 * Reading confidential-asset events. Kept free of `@polymesh/dart-wasm` so the transaction
 * context can use it without loading the WASM.
 */

import type { PartyRole } from '@/types/roles';
import type { ApiPromise } from '@polkadot/api';
import type { EventRecord } from '@polkadot/types/interfaces';

/**
 * The leaf index and commitment of the transaction's last
 * `ConfidentialAssets.AccountStateUpdated` event (the WASM client reads the last one too).
 * @throws Error if the events hold no such event
 */
export function findAccountStateUpdated(
  events: EventRecord[],
  polkadotApi: ApiPromise,
): { leafIndex: bigint; commitment: string } {
  let found: { leafIndex: bigint; commitment: string } | undefined;
  for (const { event } of events) {
    if (polkadotApi.events.confidentialAssets.AccountStateUpdated.is(event)) {
      found = {
        leafIndex: event.data.leafIndex.toBigInt(),
        commitment: event.data.accountCommitment.toHex(),
      };
    }
  }
  if (!found) {
    throw new Error(
      'The transaction has no ConfidentialAssets.AccountStateUpdated event',
    );
  }
  return found;
}

/** One party's account state update in an `executeInstantSettlement` transaction. */
export interface InstantAffirmationUpdate {
  role: PartyRole;
  legId: number;
  leafIndex: bigint;
  /** The new state commitment (`0x` hex). */
  commitment: string;
  /** The nullifier the party's proof spent (`0x` hex). */
  nullifier: string;
}

/**
 * The instant-affirmation `ConfidentialAssets.AccountStateUpdated` events of `settlementRef`, in
 * event order: one per leg's sender (`InstantSenderAffirmation`) and receiver
 * (`InstantReceiverAffirmation`). A party's update is the last entry with its `role` and `legId`,
 * as the library reads it (`InstantSettlementResult`). Events of other kinds and of other
 * settlements are skipped. `findAccountStateUpdated` (the last event of any kind) must not be
 * used for a bundle: it updates several states.
 */
export function findInstantAffirmationUpdates(
  events: EventRecord[],
  polkadotApi: ApiPromise,
  settlementRef: string,
): InstantAffirmationUpdate[] {
  const ref = settlementRef.toLowerCase();
  const found: InstantAffirmationUpdate[] = [];
  for (const { event } of events) {
    if (!polkadotApi.events.confidentialAssets.AccountStateUpdated.is(event)) {
      continue;
    }
    const action = event.data.updateAction;
    let role: InstantAffirmationUpdate['role'];
    let update: (typeof action)['asInstantSenderAffirmation'];
    if (action.isInstantSenderAffirmation) {
      role = 'sender';
      update = action.asInstantSenderAffirmation;
    } else if (action.isInstantReceiverAffirmation) {
      role = 'receiver';
      update = action.asInstantReceiverAffirmation;
    } else {
      continue;
    }
    if (update.legRef.settlement.toHex().toLowerCase() !== ref) continue;
    found.push({
      role,
      legId: update.legRef.legId.toNumber(),
      leafIndex: event.data.leafIndex.toBigInt(),
      commitment: event.data.accountCommitment.toHex(),
      nullifier: update.nullifier.toHex(),
    });
  }
  return found;
}

/** The last update of `role` for leg `legId` in `updates`, or undefined. */
export function instantUpdateOf(
  updates: readonly InstantAffirmationUpdate[],
  role: InstantAffirmationUpdate['role'],
  legId: number,
): InstantAffirmationUpdate | undefined {
  let last: InstantAffirmationUpdate | undefined;
  for (const u of updates) {
    if (u.role === role && u.legId === legId) last = u;
  }
  return last;
}

/**
 * The kind of an account state update, as `AccountStateUpdated` names it: the library's
 * `TransitionKind` plus `AccountAssetRegistration` (a registration spends no earlier state).
 */
export type StateUpdateKind =
  | 'AccountAssetRegistration'
  | 'AssetMinting'
  | 'SenderAffirmation'
  | 'ReceiverAffirmation'
  | 'SenderUpdateCounter'
  | 'ReceiverClaim'
  | 'SenderRevertAffirmation'
  | 'ReceiverRevertAffirmation'
  | 'InstantSenderAffirmation'
  | 'InstantReceiverAffirmation';

/** One `ConfidentialAssets.AccountStateUpdated` event, decoded. All its fields are public. */
export interface AccountStateUpdateEvent {
  leafIndex: bigint;
  /** The new state commitment (`0x` hex). */
  commitment: string;
  kind: StateUpdateKind;
  /** The nullifier the update spent; null for a registration (it spends nothing). */
  nullifier: string | null;
  /** The leg of the eight leg kinds; null for a registration and a mint. */
  legRef: { settlementId: string; legId: number } | null;
  /** Registration and mint: the account public key (`0x` hex). */
  account?: string;
  /** Registration and mint: the asset ID (decimal). */
  assetId?: string;
  /** Mint: the amount minted (decimal, smallest unit). */
  amount?: string;
  /** Registration: the registration counter. */
  counter?: number;
}

/**
 * Every `ConfidentialAssets.AccountStateUpdated` of `events`, in event order. For display (the
 * public record of a transaction): the commit path reads `findAccountStateUpdated` and
 * `findInstantAffirmationUpdates`. An action this build does not know is left out.
 */
export function readAccountStateUpdates(
  events: EventRecord[],
  polkadotApi: ApiPromise,
): AccountStateUpdateEvent[] {
  const found: AccountStateUpdateEvent[] = [];
  for (const { event } of events) {
    if (!polkadotApi.events.confidentialAssets.AccountStateUpdated.is(event)) {
      continue;
    }
    const base = {
      leafIndex: event.data.leafIndex.toBigInt(),
      commitment: event.data.accountCommitment.toHex(),
    };
    const action = event.data.updateAction;
    const kind = action.type;
    const leg = (update: {
      nullifier: { toHex(): string };
      legRef: {
        settlement: { toHex(): string };
        legId: { toNumber(): number };
      };
    }): AccountStateUpdateEvent => ({
      ...base,
      kind,
      nullifier: update.nullifier.toHex(),
      legRef: {
        settlementId: update.legRef.settlement.toHex(),
        legId: update.legRef.legId.toNumber(),
      },
    });
    // No default arm: a new variant fails the typecheck here.
    switch (kind) {
      case 'AccountAssetRegistration': {
        const r = action.asAccountAssetRegistration;
        found.push({
          ...base,
          kind,
          nullifier: null,
          legRef: null,
          account: r.account.toHex(),
          assetId: r.assetId.toString(),
          counter: r.counter.toNumber(),
        });
        break;
      }
      case 'AssetMinting': {
        const m = action.asAssetMinting;
        found.push({
          ...base,
          kind,
          nullifier: m.nullifier.toHex(),
          legRef: null,
          account: m.account.toHex(),
          assetId: m.assetId.toString(),
          amount: m.amount.toString(),
        });
        break;
      }
      case 'SenderAffirmation':
        found.push(leg(action.asSenderAffirmation));
        break;
      case 'ReceiverAffirmation':
        found.push(leg(action.asReceiverAffirmation));
        break;
      case 'SenderUpdateCounter':
        found.push(leg(action.asSenderUpdateCounter));
        break;
      case 'ReceiverClaim':
        found.push(leg(action.asReceiverClaim));
        break;
      case 'SenderRevertAffirmation':
        found.push(leg(action.asSenderRevertAffirmation));
        break;
      case 'ReceiverRevertAffirmation':
        found.push(leg(action.asReceiverRevertAffirmation));
        break;
      case 'InstantSenderAffirmation':
        found.push(leg(action.asInstantSenderAffirmation));
        break;
      case 'InstantReceiverAffirmation':
        found.push(leg(action.asInstantReceiverAffirmation));
        break;
      default: {
        // Display data only: an update this build cannot decode is left out, not an error.
        const unknown: never = kind;
        void unknown;
      }
    }
  }
  return found;
}

/** The transaction fee an extrinsic paid (`transactionPayment.TransactionFeePaid`). */
export interface FeePaid {
  /** The account charged (SS58). */
  payer: string;
  /** In the chain's smallest unit (decimal). */
  amount: string;
  tip: string;
}

/** A protocol fee an extrinsic paid (`protocolFee.FeeCharged`). */
export interface ProtocolFeePaid {
  payer: string;
  amount: string;
}

/**
 * The fee events of `events`: `transactionPayment.TransactionFeePaid` and
 * `protocolFee.FeeCharged`, or null for each that is absent (also on a chain without them).
 */
export function feesPaid(
  events: EventRecord[],
  polkadotApi: ApiPromise,
): { fee: FeePaid | null; protocolFee: ProtocolFeePaid | null } {
  const feeEvent = polkadotApi.events.transactionPayment?.TransactionFeePaid;
  const protocolEvent = polkadotApi.events.protocolFee?.FeeCharged;
  let fee: FeePaid | null = null;
  let protocolFee: ProtocolFeePaid | null = null;
  for (const { event } of events) {
    if (feeEvent?.is(event)) {
      const [who, actualFee, tip] = event.data;
      fee = {
        payer: who.toString(),
        amount: actualFee.toString(),
        tip: tip.toString(),
      };
    } else if (protocolEvent?.is(event)) {
      const [payer, amount] = event.data;
      protocolFee = { payer: payer.toString(), amount: amount.toString() };
    }
  }
  return { fee, protocolFee };
}
