/**
 * The public record of a confidential transaction: what anyone with a node or the indexer can
 * read of it, as plain data (no bigint, no library objects). Built by the service that submits,
 * from its own inputs and the transaction's events; shown by `src/components/chain/`. Display
 * data only: no commit, discard or proof decision reads it.
 *
 * What each `confidentialAssets` extrinsic publishes (polymesh-types 7.9.0 and the v8.2.1
 * pallet). The signing account and the fee it paid are public for every call; the signer need
 * not be a party (the leg calls check only that the origin is signed).
 *
 * - registerAccounts: the account key and encryption key, bound to the signer's identity.
 * - registerAccountAssets: the account, asset ID, counter and first commitment.
 * - mintAsset: the account, asset ID, amount, new total supply, nullifier, commitment, root block.
 * - createAsset / updateAssetKeys / setAssetFrozen: everything (name, symbol, decimals,
 *   auditor and mediator keys, freeze state); the asset tree leaf changes.
 * - createSettlement: the memo, the asset tree root block, each leg's encrypted bytes. Not the
 *   amount, asset ID, sender or receiver.
 * - the eight leg proofs: the leg and side, nullifier, new commitment, root block. Not the
 *   amount, asset ID, account or the leaf spent.
 * - mediatorAffirmation: the leg, accept or reject, the mediator's index in the leg.
 * - executeInstantSettlement: the settlement as createSettlement, then every leg proof of every
 *   party and every mediator acceptance, in one extrinsic.
 */

import type {
  AccountStateUpdateEvent,
  StateUpdateKind,
} from '@/services/transaction/events';
import { feesPaid } from '@/services/transaction/events';
import type { TransactionResult } from '@/services/transaction/types';
import type { LegProofCall } from '@/workers/dartProtocol';
import { LEG_PROOF_KINDS } from '@/workers/dartProtocol';
import type { ApiPromise } from '@polkadot/api';

export type { StateUpdateKind } from '@/services/transaction/events';

export type ChainCall =
  | 'registerAccounts'
  | 'registerAccountAssets'
  | 'mintAsset'
  | 'createAsset'
  | 'createSettlement'
  | 'executeInstantSettlement'
  | 'mediatorAffirmation'
  | 'senderAffirmation'
  | 'receiverAffirmation'
  | 'senderUpdateCounter'
  | 'receiverClaim'
  | 'senderRevertAffirmation'
  | 'receiverRevertAffirmation'
  | 'instantSenderAffirmation'
  | 'instantReceiverAffirmation'
  | 'setAssetFrozen'
  | 'updateAssetKeys';

/** Every call, in the order the copy lists them. */
export const CHAIN_CALLS: readonly ChainCall[] = [
  'registerAccounts',
  'registerAccountAssets',
  'mintAsset',
  'createAsset',
  'createSettlement',
  'executeInstantSettlement',
  'mediatorAffirmation',
  'senderAffirmation',
  'receiverAffirmation',
  'senderUpdateCounter',
  'receiverClaim',
  'senderRevertAffirmation',
  'receiverRevertAffirmation',
  'instantSenderAffirmation',
  'instantReceiverAffirmation',
  'setAssetFrozen',
  'updateAssetKeys',
];

/** The eight calls that spend a party's account state for a leg. */
export const LEG_PROOF_CALLS: ReadonlySet<ChainCall> = new Set<ChainCall>(
  Object.values(LEG_PROOF_KINDS).map((k) => k.call),
);
/** The call of an extrinsic tag (`confidentialAssets.<call>`), or null for another pallet. */
export function chainCallOfTag(tag: string): ChainCall | null {
  const [section, method] = tag.split('.');
  if (section !== 'confidentialAssets') return null;
  return (CHAIN_CALLS as readonly string[]).includes(method)
    ? (method as ChainCall)
    : null;
}

/** Who sent it, where it landed, what it cost. All public. */
export interface ChainEnvelope {
  call: ChainCall;
  /** `indexer`: rebuilt from an indexer row, not from this app's own transaction. */
  source: 'transaction' | 'indexer';
  txHash: string | null;
  blockHash: string | null;
  blockNumber: number | null;
  txIndex: number | null;
  /** False only for an indexer row above the finalized head. */
  final: boolean;
  /** The signing account (SS58), or null when not known (an indexer row). */
  signer: string | null;
  /** From `transactionPayment.TransactionFeePaid`; null when absent. Smallest unit. */
  fee: { payer: string; amount: string; tip: string } | null;
  /** From `protocolFee.FeeCharged`, when present. */
  protocolFee: { payer: string; amount: string } | null;
}

/** One account state update: what the proof said, and what the chain's event recorded. */
export interface ChainStateUpdate {
  /** e.g. "Leg ID 0, sender" in a bundle; undefined for a single update. */
  label?: string;
  kind: StateUpdateKind;
  /** `proof.nullifier()`; null for a registration (it spends nothing) or when not known. */
  nullifier: string | null;
  /** `proof.updatedCommitment()`; for a registration, the registration state's commitment. */
  proofCommitment: string | null;
  /** `proof.rootBlock()`; null for a registration. */
  rootBlock: number | null;
  legRef: { settlementId: string; legId: number } | null;
  /** The `AccountStateUpdated` event matched to this update; null if none was found. */
  event: {
    leafIndex: string;
    commitment: string;
    nullifier: string | null;
    kind: StateUpdateKind;
  } | null;
  /** true: the event's commitment, nullifier and kind equal the proof's. null: a side is missing. */
  matches: boolean | null;
  /** Present only where the chain publishes them (registration, mint). */
  publicAccount?: string;
  publicAssetId?: string;
  publicAmount?: string;
  publicCounter?: number;
}

export type ChainDetails =
  | {
      call: 'registerAccounts';
      accountPublicKey: string;
      encryptionPublicKey: string;
      /** From the `AccountRegistered` event. */
      did: string | null;
    }
  | {
      call: 'createAsset';
      assetId: string;
      name: string;
      symbol: string;
      decimals: number;
      auditors: string[];
      mediators: string[];
      dataBytes: number;
    }
  | {
      call: 'createSettlement' | 'executeInstantSettlement';
      settlementId: string;
      memo: string | null;
      assetRootBlock: number;
      legs: { legId: number; encryptedBytes: number }[];
      mediatorAcceptances?: number;
    }
  | {
      call: 'mediatorAffirmation';
      settlementId: string;
      legId: number;
      accept: boolean;
      keyIndex: number | null;
    }
  | {
      call: 'setAssetFrozen';
      assetId: string;
      frozen: boolean;
      changed: boolean;
      origin: string | null;
      assetLeaf: string | null;
    }
  | {
      call: 'updateAssetKeys';
      assetId: string;
      auditors: string[];
      mediators: string[];
      assetLeaf: string | null;
    }
  | null;

export interface ChainRecord {
  envelope: ChainEnvelope;
  /** Encoded size of the call's proof argument, and how many proofs it holds. */
  proof: { bytes: number; count: number } | null;
  updates: ChainStateUpdate[];
  details: ChainDetails;
}

/** The envelope of this app's own transaction `result`. */
export function envelopeOf(
  call: ChainCall,
  result: TransactionResult,
  polkadotApi: ApiPromise,
): ChainEnvelope {
  const { fee, protocolFee } = feesPaid(result.events, polkadotApi);
  return {
    call,
    source: 'transaction',
    txHash: result.txHash,
    blockHash: result.blockHash,
    blockNumber: result.blockNumber,
    txIndex: result.txIndex,
    // `signAndWatch` resolves at finality.
    final: true,
    signer: result.signer ?? null,
    fee,
    protocolFee,
  };
}

const same = (a: string | null, b: string | null) =>
  a === null || b === null ? a === b : a.toLowerCase() === b.toLowerCase();

export interface StateUpdateInput {
  label?: string;
  kind: StateUpdateKind;
  /** The proof's public values (`PendingStateProof.publicValues`). */
  publicValues?: { nullifier: string | null; updatedCommitment: string } | null;
  rootBlock: number | null;
  legRef?: { settlementId: string; legId: number } | null;
  /** The matched event (`matchUpdateEvent`). */
  event?: AccountStateUpdateEvent | null;
  publicAccount?: string;
  publicAssetId?: string;
  publicAmount?: string;
  publicCounter?: number;
}

/** One update, with `matches` computed from the proof's values and the event's. */
export function stateUpdate(input: StateUpdateInput): ChainStateUpdate {
  const nullifier = input.publicValues?.nullifier ?? null;
  const proofCommitment = input.publicValues?.updatedCommitment ?? null;
  const event = input.event
    ? {
        leafIndex: input.event.leafIndex.toString(),
        commitment: input.event.commitment,
        nullifier: input.event.nullifier,
        kind: input.event.kind,
      }
    : null;
  const matches =
    event === null || proofCommitment === null
      ? null
      : same(event.commitment, proofCommitment) &&
        same(event.nullifier, nullifier) &&
        event.kind === input.kind;
  const update: ChainStateUpdate = {
    kind: input.kind,
    nullifier,
    proofCommitment,
    rootBlock: input.rootBlock,
    legRef: input.legRef ?? null,
    event,
    matches,
  };
  if (input.label !== undefined) update.label = input.label;
  if (input.publicAccount !== undefined) {
    update.publicAccount = input.publicAccount;
  }
  if (input.publicAssetId !== undefined) {
    update.publicAssetId = input.publicAssetId;
  }
  if (input.publicAmount !== undefined) {
    update.publicAmount = input.publicAmount;
  }
  if (input.publicCounter !== undefined) {
    update.publicCounter = input.publicCounter;
  }
  return update;
}

/**
 * The event of `updates` for the proof that spent `nullifier` (unique per update). A
 * registration spends none: its event is matched by commitment.
 */
export function matchUpdateEvent(
  updates: readonly AccountStateUpdateEvent[],
  by: { nullifier: string } | { commitment: string },
): AccountStateUpdateEvent | null {
  for (const u of updates) {
    if ('nullifier' in by) {
      if (u.nullifier !== null && same(u.nullifier, by.nullifier)) return u;
    } else if (same(u.commitment, by.commitment)) {
      return u;
    }
  }
  return null;
}

export function recordOf(
  envelope: ChainEnvelope,
  proof: ChainRecord['proof'],
  updates: ChainStateUpdate[],
  details: ChainDetails,
): ChainRecord {
  return { envelope, proof, updates, details };
}

/** True when every update matches its event; null when any is unmatched or there are none. */
export function matchAll(record: ChainRecord): boolean | null {
  if (record.updates.length === 0) return null;
  let all: boolean | null = true;
  for (const u of record.updates) {
    if (u.matches === false) return false;
    if (u.matches === null) all = null;
  }
  return all;
}

/** The call of each update kind, for a record rebuilt from an indexer row. */
const CALL_OF_KIND: Record<StateUpdateKind, ChainCall> = {
  AccountAssetRegistration: 'registerAccountAssets',
  AssetMinting: 'mintAsset',
  ...(Object.fromEntries(
    Object.values(LEG_PROOF_KINDS).map((k) => [k.transition, k.call]),
  ) as Record<
    (typeof LEG_PROOF_KINDS)[keyof typeof LEG_PROOF_KINDS]['transition'],
    LegProofCall
  >),
};

/** What `recordFromIndexerUpdate` needs of an indexer's account state update row. */
export interface IndexerUpdateRow {
  kind: StateUpdateKind;
  blockNumber: number | null;
  final: boolean;
  extrinsicHash?: string | null;
  leafIndex: string;
  commitment: string;
  nullifier: string | null;
  legRef: { settlementId: string; legId: number } | null;
  /** A call that `executeInstantSettlement` bundled, when the row says so. */
  call?: ChainCall;
  account?: string;
  assetId?: string;
  amount?: string;
}

/**
 * The public record of one indexer row (an activity row): no signer, no fee, and no proof side,
 * so `matches` is null. The event is the row.
 */
export function recordFromIndexerUpdate(row: IndexerUpdateRow): ChainRecord {
  const update = stateUpdate({
    kind: row.kind,
    publicValues: null,
    rootBlock: null,
    legRef: row.legRef,
    publicAccount: row.account,
    publicAssetId: row.assetId,
    publicAmount: row.amount,
  });
  update.nullifier = row.nullifier;
  update.event = {
    leafIndex: row.leafIndex,
    commitment: row.commitment,
    nullifier: row.nullifier,
    kind: row.kind,
  };
  return recordOf(
    {
      call: row.call ?? CALL_OF_KIND[row.kind],
      source: 'indexer',
      txHash: row.extrinsicHash ?? null,
      blockHash: null,
      blockNumber: row.blockNumber,
      txIndex: null,
      final: row.final,
      signer: null,
      fee: null,
      protocolFee: null,
    },
    null,
    [update],
    null,
  );
}

/** The settlement details of a `SettlementCreated` event in `events` (create or instant). */
export function settlementDetailsOf(
  call: 'createSettlement' | 'executeInstantSettlement',
  events: TransactionResult['events'],
  polkadotApi: ApiPromise,
  fallback: { settlementId: string; memo: string | null; rootBlock: number },
): Extract<NonNullable<ChainDetails>, { call: typeof call }> {
  for (const { event } of events) {
    if (polkadotApi.events.confidentialAssets.SettlementCreated.is(event)) {
      const { settlementRef, assetRootBlock, legs } = event.data;
      return {
        call,
        settlementId: settlementRef.toHex(),
        memo: fallback.memo,
        assetRootBlock: assetRootBlock.toNumber(),
        legs: [...legs].map((leg, legId) => ({
          legId,
          encryptedBytes: leg.length,
        })),
      };
    }
  }
  return {
    call,
    settlementId: fallback.settlementId,
    memo: fallback.memo,
    assetRootBlock: fallback.rootBlock,
    legs: [],
  };
}

/** The mediator's index in the leg, from `MediatorAffirmed` / `MediatorRejected`. */
export function mediatorKeyIndexOf(
  events: TransactionResult['events'],
  polkadotApi: ApiPromise,
): number | null {
  const { MediatorAffirmed, MediatorRejected } =
    polkadotApi.events.confidentialAssets;
  for (const { event } of events) {
    if (MediatorAffirmed.is(event) || MediatorRejected.is(event)) {
      return event.data.keyIndex.toNumber();
    }
  }
  return null;
}

/** The caller's identity of an `AccountRegistered` event, or null. */
export function registeredDidOf(
  events: TransactionResult['events'],
  polkadotApi: ApiPromise,
): string | null {
  for (const { event } of events) {
    if (polkadotApi.events.confidentialAssets.AccountRegistered.is(event)) {
      return event.data.callerDid.toHex();
    }
  }
  return null;
}
