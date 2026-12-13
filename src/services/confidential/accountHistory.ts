/**
 * What has this account done with this asset? Its activity, rebuilt from its keys and the
 * chain's public updates: the read-only form of steps 1 and 2 of the library's
 * `docs/RECOVERY.md`.
 *
 * 1. The registration state is re-derived from the keys (`deriveAccountAssetState`), and must
 *    reproduce the registration leaf the chain holds (`findChainRegistration`, which reads the
 *    chain only), else the account registered with another identity or counter and nothing
 *    more is asked.
 * 2. Its upcoming nullifiers are computed, an update source is asked for the updates that spent
 *    them (`updateSource.ts`: the indexer, by bucket, the first two bytes of each nullifier,
 *    never the nullifiers themselves; or the chain's own events), and the updates are replayed
 *    in nullifier order with `applyObservedTransition`, each leg's amount decrypted with the keys.
 *
 * Before an update is applied, the commitment the source reports for it must be the one the
 * chain stored at its leaf index (`chainLeaves`, `confidentialAssets.accountLeaves`, one
 * multi-query per batch); `applyObservedTransition` then checks that the update, with its amount,
 * turns the state into exactly that commitment. So every row ends at a leaf the chain holds, and
 * a wrong or malicious source can withhold rows (the list ends early) or stop the walk
 * (`NotTheChainsCommitment`, `NotOnChain`, `CommitmentMismatch`), but can't make a wrong amount
 * or balance appear. Not covered: a leg's counterparty key, which is read from the indexer's
 * leg bytes, and the dates and blocks, which are the source's.
 *
 * Rows from blocks above the finalized head are returned but not settled: `settled` is the
 * checkpoint after the last final row, so a later walk resumes from it and replays the rest.
 *
 * The walk itself never saves anything. Activity shows its rows; recovery (`stateRecovery.ts`)
 * takes its settled checkpoint, checks it against the chain (step 3) and only then saves.
 */

import type { IndexedUpdate } from '@/services/indexer';
import {
  AMOUNTLESS_KINDS,
  LEG_PROOF_KINDS,
  legProofKindOfTransition,
} from '@/workers/dartProtocol';
import type { TransitionKind } from '@polymesh/dart-wasm';
import type { DartApi, HistoryAppliedRow, HistoryUpdateInput } from './dartApi';
import { legBytesFromIndexerHex } from './indexerLegBytes';
import type { UpdateSource } from './updateSource';

/** The chain's `accountLeaves` at these indices (0x hex), `null` where it has none. */
export type ChainLeavesReader = (
  indices: bigint[],
) => Promise<(string | null)[]>;

/** Nullifiers looked up per round. */
export const HISTORY_BATCH = 32;
/** Rounds per call before the walk returns `more`: 2048 updates. */
export const DEFAULT_MAX_ROUNDS = 64;

/** The first two bytes of a nullifier, big-endian: the library's `nullifierPrefix`. */
export function prefixOf(nullifier: string): number {
  return parseInt(nullifier.slice(2, 6), 16);
}

export type ActivityDirection = 'in' | 'out' | 'none';

/** Whether an update of `kind` moved the balance in, out, or not at all. */
export function activityDirection(kind: string): ActivityDirection {
  if (kind === 'AssetMinting') return 'in';
  const legKind = legProofKindOfTransition(kind);
  return (legKind && LEG_PROOF_KINDS[legKind].direction) ?? 'none';
}

export class HistoryUnavailableError extends Error {
  readonly reason: 'registration-mismatch';
  constructor(reason: 'registration-mismatch') {
    super(
      "This account's registration for the asset can't be re-derived from this key.",
    );
    this.name = 'HistoryUnavailableError';
    this.reason = reason;
  }
}

/** Where a walk stopped: continue from it. Bytes, so held in memory only. */
export interface HistoryCheckpoint {
  stateBytes: Uint8Array;
  commitment: string;
  balance: string;
  counter: number;
  nullifiers: string[];
  /** The leaf the state's commitment is at (decimal): the registration's, then each update's. */
  leafIndex: string;
}

export interface ActivityRow {
  updateId: string;
  kind: string;
  direction: ActivityDirection;
  /** Decimal string; `null` for the kinds that move no amount. */
  amount: string | null;
  balanceAfter: string;
  /** Pending legs after the update. */
  counterAfter: number;
  /** `null` for a registration found on the chain, whose block is not known. */
  block: number | null;
  atMs: number | null;
  /** At or below the finalized head. */
  final: boolean;
  extrinsicHash: string | null;
  call: string | null;
  /** What anyone reading the chain sees of the update. */
  public: {
    nullifier: string | null;
    commitment: string;
    leafIndex: string;
    /** The encrypted leg's size in bytes; `null` without a leg. */
    legBytesLength: number | null;
    /** A mint's amount, which is public. */
    mintAmount: string | null;
  };
  leg: {
    settlementId: string;
    legId: number;
    settlementStatus: string;
    memo: string | null;
    /** The other party's encryption key, `null` when the leg hides it. Not verified. */
    counterpartyEncryptionKey: string | null;
    /** The leg's amount decrypted with the keys, also when the update moved none. */
    amount: string | null;
  } | null;
}

export type HistoryEnd =
  | 'latest'
  | 'more'
  | { stopped: string; atUpdateId: string };

export interface HistoryRegistration {
  did: string;
  counter: number;
  commitment: string;
  leafIndex: string;
  /** `null` when not known (found on the chain at the finalized head: final). */
  block: number | null;
  atMs: number | null;
  updateId?: string;
}

/** The checkpoint after the last row at or below the finalized head, and how many rows led to it. */
export interface HistorySettled {
  checkpoint: HistoryCheckpoint;
  /** The first `rows` of the returned rows are final. */
  rows: number;
}

function checkpointOf(
  r: {
    stateBytes: Uint8Array;
    commitment: string;
    balance: bigint;
    counter: number;
    nullifiers: string[];
  },
  leafIndex: string,
): HistoryCheckpoint {
  return {
    stateBytes: r.stateBytes,
    commitment: r.commitment.toLowerCase(),
    balance: r.balance.toString(),
    counter: r.counter,
    nullifiers: r.nullifiers,
    leafIndex,
  };
}

function rowOf(
  update: IndexedUpdate,
  applied: HistoryAppliedRow,
  finalizedNumber: number,
): ActivityRow {
  const leg = applied.leg;
  const counterparty =
    leg?.role === 'Sender'
      ? leg.receiver
      : leg?.role === 'Receiver'
        ? leg.sender
        : undefined;
  return {
    updateId: update.id,
    kind: update.kind,
    direction: activityDirection(update.kind),
    amount: applied.amount !== undefined ? applied.amount.toString() : null,
    balanceAfter: applied.balanceAfter.toString(),
    counterAfter: applied.counterAfter,
    block: update.block,
    atMs: update.atMs,
    final: update.block <= finalizedNumber,
    extrinsicHash: update.extrinsicHash,
    call: update.call,
    public: {
      nullifier: update.nullifier,
      commitment: update.commitment,
      leafIndex: update.leafIndex,
      legBytesLength: update.leg
        ? (update.leg.encryptedData.length - 2) / 2
        : null,
      mintAmount: update.kind === 'AssetMinting' ? update.amount : null,
    },
    leg: update.leg
      ? {
          settlementId: update.leg.settlementId,
          legId: update.leg.legId,
          settlementStatus: update.leg.settlementStatus,
          memo: update.leg.memo,
          counterpartyEncryptionKey: counterparty ?? null,
          amount: leg ? leg.amount.toString() : null,
        }
      : null,
  };
}

/** The input of one update, or the code to stop with if it can't be sent. */
function inputOf(u: IndexedUpdate): HistoryUpdateInput | { stop: string } {
  if (u.kind === 'AssetMinting') {
    if (u.amount === null) return { stop: 'MissingAmount' };
    return {
      kind: u.kind,
      amount: BigInt(u.amount),
      newCommitment: u.commitment,
      leafIndex: BigInt(u.leafIndex),
    };
  }
  let legBytes: Uint8Array | undefined;
  // The chain source has no leg bytes for a kind that moves no amount (it reads only the legs
  // it needs): such an update is replayed without them. A kind with an amount needs them.
  if (u.leg && u.leg.encryptedData === '' && AMOUNTLESS_KINDS.has(u.kind)) {
    // nothing to send
  } else if (u.leg) {
    try {
      legBytes = legBytesFromIndexerHex(u.leg.encryptedData);
    } catch {
      return { stop: 'DecodeFailed' };
    }
  }
  return {
    // An unknown kind is sent as is: the worker stops at it with `UnknownTransitionKind`.
    kind: u.kind as TransitionKind,
    ...(legBytes ? { legBytes } : {}),
    newCommitment: u.commitment,
    leafIndex: BigInt(u.leafIndex),
  };
}

/** The index of the first update whose commitment is not the chain's leaf, with its code. */
async function firstNotOnChain(
  updates: IndexedUpdate[],
  chainLeaves: ChainLeavesReader,
): Promise<{ index: number; code: string } | undefined> {
  if (updates.length === 0) return undefined;
  const leaves = await chainLeaves(updates.map((u) => BigInt(u.leafIndex)));
  for (const [index, u] of updates.entries()) {
    const leaf = leaves[index];
    if (leaf === null || leaf === undefined)
      return { index, code: 'NotOnChain' };
    if (leaf.toLowerCase() !== u.commitment.toLowerCase()) {
      return { index, code: 'NotTheChainsCommitment' };
    }
  }
  return undefined;
}

export async function walkAccountHistory({
  source,
  dart,
  chainLeaves,
  assetId,
  registration,
  resume,
  finalizedNumber,
  maxRounds = DEFAULT_MAX_ROUNDS,
  onProgress,
  signal,
}: {
  /** Where the updates are looked up (`updateSource.ts`). */
  source: UpdateSource;
  dart: Pick<DartApi, 'historyStart' | 'historyApply'>;
  /** Reads the chain's leaves: each update is checked against it before it is applied. */
  chainLeaves: ChainLeavesReader;
  assetId: number;
  /** Where the walk starts; not read when it resumes from a checkpoint. */
  registration?: HistoryRegistration;
  /** Continue an earlier walk from a settled (final) checkpoint: only rows after it are returned. */
  resume?: HistoryCheckpoint;
  finalizedNumber: number;
  maxRounds?: number;
  onProgress?: (rows: number) => void;
  signal?: AbortSignal;
}): Promise<{
  rows: ActivityRow[];
  checkpoint: HistoryCheckpoint;
  /** Where the next walk resumes; `null` when not even the registration is final. */
  settled: HistorySettled | null;
  end: HistoryEnd;
}> {
  const rows: ActivityRow[] = [];
  let checkpoint: HistoryCheckpoint;
  let settled: HistorySettled | null = null;
  /** False once a row above the finalized head was returned: later ones are above it too. */
  let allFinal = true;
  if (resume) {
    checkpoint = resume;
    settled = { checkpoint, rows: 0 };
  } else {
    if (!registration) {
      throw new Error('A walk starts from a registration or a checkpoint.');
    }
    const [leaf] = await chainLeaves([BigInt(registration.leafIndex)]);
    const start = await dart.historyStart({
      assetId,
      did: registration.did,
      counter: registration.counter,
      lookahead: HISTORY_BATCH,
    });
    const commitment = registration.commitment.toLowerCase();
    if (
      start.commitment.toLowerCase() !== commitment ||
      leaf?.toLowerCase() !== commitment
    ) {
      throw new HistoryUnavailableError('registration-mismatch');
    }
    checkpoint = checkpointOf(
      { ...start, balance: 0n, counter: 0 },
      registration.leafIndex,
    );
    const final =
      registration.block === null || registration.block <= finalizedNumber;
    rows.push({
      updateId:
        registration.updateId ?? registration.leafIndex.padStart(10, '0'),
      kind: 'AccountAssetRegistration',
      direction: 'none',
      amount: null,
      balanceAfter: '0',
      counterAfter: 0,
      block: registration.block,
      atMs: registration.atMs,
      final,
      extrinsicHash: null,
      call: null,
      public: {
        nullifier: null,
        commitment,
        leafIndex: registration.leafIndex,
        legBytesLength: null,
        mintAmount: null,
      },
      leg: null,
    });
    if (final) settled = { checkpoint, rows: 1 };
    else allFinal = false;
    onProgress?.(rows.length);
  }

  /** Applies `updates` (already checked) to the checkpoint; the code and index it stopped at. */
  const apply = async (
    updates: IndexedUpdate[],
  ): Promise<{ index: number; code: string } | undefined> => {
    const inputs: HistoryUpdateInput[] = [];
    let localStop: { index: number; code: string } | undefined;
    for (const [index, u] of updates.entries()) {
      const input = inputOf(u);
      if ('stop' in input) {
        localStop = { index, code: input.stop };
        break;
      }
      inputs.push(input);
    }
    if (inputs.length === 0) return localStop;
    const result = await dart.historyApply({
      stateBytes: checkpoint.stateBytes,
      updates: inputs,
      lookahead: HISTORY_BATCH,
    });
    signal?.throwIfAborted();
    result.applied.forEach((applied, i) =>
      rows.push(rowOf(updates[i], applied, finalizedNumber)),
    );
    const last = updates[result.applied.length - 1];
    checkpoint = checkpointOf(
      result,
      last ? last.leafIndex : checkpoint.leafIndex,
    );
    onProgress?.(rows.length);
    return result.stoppedAt ?? localStop;
  };

  for (let round = 0; round < maxRounds; round++) {
    signal?.throwIfAborted();
    const byNullifier = await source.lookup(checkpoint.nullifiers, {
      afterLeafIndex: BigInt(checkpoint.leafIndex),
      signal,
    });
    signal?.throwIfAborted();
    // In nullifier order, up to the first nullifier the chain has not published yet.
    const found: IndexedUpdate[] = [];
    for (const n of checkpoint.nullifiers) {
      const u = byNullifier.get(n.toLowerCase());
      if (!u) break;
      found.push(u);
    }
    if (found.length === 0) return { rows, checkpoint, settled, end: 'latest' };

    // Only updates whose commitment is the chain's own leaf are applied.
    const notOnChain = await firstNotOnChain(found, chainLeaves);
    signal?.throwIfAborted();
    const updates = notOnChain ? found.slice(0, notOnChain.index) : found;

    // The final updates first, so the walk can settle after them; then the rest.
    const cut = allFinal
      ? updates.findIndex((u) => u.block > finalizedNumber)
      : 0;
    const finalPart = cut === -1 ? updates : updates.slice(0, cut);
    const restPart = cut === -1 ? [] : updates.slice(cut);
    let stop = await apply(finalPart);
    if (allFinal) {
      settled = { checkpoint, rows: rows.length };
      if (restPart.length > 0) allFinal = false;
    }
    if (!stop && restPart.length > 0) {
      const restStop = await apply(restPart);
      if (restStop)
        stop = { ...restStop, index: restStop.index + finalPart.length };
    }
    if (!stop && notOnChain) stop = notOnChain;
    if (stop) {
      return {
        rows,
        checkpoint,
        settled,
        end: {
          stopped: stop.code,
          atUpdateId: updates[stop.index]?.id ?? found[stop.index].id,
        },
      };
    }
    if (found.length < HISTORY_BATCH) {
      return { rows, checkpoint, settled, end: 'latest' };
    }
  }
  return { rows, checkpoint, settled, end: 'more' };
}
