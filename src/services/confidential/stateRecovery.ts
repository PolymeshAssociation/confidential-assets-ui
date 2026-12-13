/**
 * State recovery: rebuild an account's `AccountAssetState` for an asset from its keys and the
 * chain, check it against chain storage, and only then save it.
 *
 * The library's `docs/RECOVERY.md`, steps 1 to 3:
 *
 * 1. Registration state. The state is re-derived from the keys
 *    (`AccountKeys.deriveAccountAssetState`, worker op `historyStart`) with the identity the chain
 *    links to the account (`accountDid`) and counter 0, and its commitment must be a leaf the
 *    chain holds (`findChainRegistration`, which reads the chain's leaves, never an indexer:
 *    RECOVERY.md looks the leaf up in an indexer by exact commitment, which would tell the
 *    indexer whose registration it is). In mode `recover`, a saved state whose commitment is the
 *    chain's leaf at its leaf index is a valid start too, and is used first: only the updates
 *    after it are replayed.
 * 2. Replay. The upcoming nullifiers (`upcomingNullifiers`) are looked up in an update source
 *    (`updateSource.ts`): the indexer by prefix bucket, or the chain's own events
 *    (`chainUpdateSource.ts`). Each update is applied with `applyObservedTransition` (worker op
 *    `historyApply`) only after its commitment was found to be the chain's `accountLeaves` at
 *    its leaf index (`walkAccountHistory`).
 * 3. Check. As of the finalized block `F`, the state's nullifier is unspent
 *    (`accountStateCommitmentNullifiers`, a bucketed `state_getKeysPaged`) and
 *    `accountLeaves(leafIndex()) == commitment()`. RECOVERY.md waits when the indexer is behind;
 *    here the chain source continues from the last verified state instead.
 *
 * Rules the code keeps:
 *
 * - R1. A state is saved only if (a) every applied update's commitment was the chain's leaf at
 *   its index, read at one finalized block `F`, (b) `applyObservedTransition` accepted it, (c)
 *   its nullifier is unspent at `F`, and (d) `accountLeaves(leafIndex)` at `F` is its
 *   commitment.
 * - R2. The indexer is never trusted and never required. What it gets wrong or withholds costs
 *   time only: the chain source continues from the last verified checkpoint.
 * - R3. The account's public key and its exact nullifiers or commitments are never sent to the
 *   indexer. Nullifier lookups at the node stay bucketed.
 * - R4. `recoverAccountState` writes nothing but what `resolveAccountStates` writes (step 0) and the
 *   public registration leaf index. `applyRecovery` is the only writer of the recovered state,
 *   and follows the conflict table (`decideRecovery`).
 * - R5. The keys are needed for `historyStart`, `historyApply` (and the leg scan); chain reads
 *   need none.
 *
 * Storage items read: `accountAssetRegistrations`, `accountDid`, `accountLeaves`,
 * `nextAccountLeafIndex`, `accountStateCommitmentNullifiers`, `settlementLegs`, `system.events`.
 * This file imports the indexer's types only: the chain-only path loads no indexer code.
 */

import type { IndexerClient } from '@/services/indexer';
import {
  getAccountAssetState,
  saveAccountAssetState,
} from '@/services/storage/assetStorage';
import {
  loadRegistrationLeaf,
  saveRegistrationLeaf,
} from '@/services/storage/registrationLeafStorage';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import { base64Encode } from '@polkadot/util-crypto';
import type { AccountAssetState } from '@polymesh/dart-wasm';
import type { HistoryCheckpoint, HistoryRegistration } from './accountHistory';
import {
  HISTORY_BATCH,
  HistoryUnavailableError,
  walkAccountHistory,
} from './accountHistory';
import { chainLeavesReader, findChainRegistration } from './chainRegistration';
import type {
  ChainSourceFailure,
  ChainUpdateSource,
} from './chainUpdateSource';
import { ChainSourceError, chainUpdateSource } from './chainUpdateSource';
import type { DartApi } from './dartApi';
import type { FinalizedBlock } from './finalizedBlock';
import { readFinalizedBlock } from './finalizedBlock';
import { restoreAccountAssetState, stateRecord } from './helpers';
import { queryNullifiersSpent } from './nullifierSpent';
import { withRestoredState } from './spendableState';
import type { StateHealthReport } from './stateHealth';
import { resolveAccountStates } from './stateHealth';
import { isStateLocked } from './stateLock';
import type { UpdateSource } from './updateSource';

/** Updates replayed per run; past it the run ends `update-budget` and Continue goes on. */
export const RECOVERY_MAX_UPDATES = 16_384;

export type RecoverySourceName = 'indexer' | 'chain';

/** A verified point of the replay, kept in memory only, to continue from. */
export interface RecoveryProgress {
  checkpoint: HistoryCheckpoint;
  /** Commitments from the start to the checkpoint, in order. */
  path: string[];
  replayed: number;
  startedFrom: 'registration' | 'local';
  /** The start's leaf index (the registration's, or the saved state's). */
  startLeafIndex: string;
  /** The finalized block every read of the run is at. */
  finalized: FinalizedBlock;
  /** Keeps its index between runs. */
  chainSource?: ChainUpdateSource;
}

export type IncompleteReason =
  /** The node no longer holds the blocks needed, and no indexer could fill in. */
  | 'history-pruned'
  | 'too-many-leaves'
  /** Resumable: Continue. */
  | 'read-budget'
  | 'update-budget'
  /** The nullifier is spent at F, yet no source has the update. */
  | 'no-update-found'
  /** A row from the chain source was refused: `detail` is the stop code. */
  | 'row-refused'
  /** The key locked mid-run: Continue asks for the password again. */
  | 'locked';

export type LocalRelation =
  /** No record. */
  | 'none'
  /** Unsupported or unreadable bytes. */
  | 'unusable'
  /** The local committed state is the recovered one, nothing pending. */
  | 'same'
  /** The same committed state, and the record holds a pending update. */
  | 'same-with-pending'
  /** The local committed state is on the path, before the recovered one. */
  | 'behind'
  /** Behind, and the record holds a pending update or shelf entries. */
  | 'behind-with-held'
  /** The local committed state is not on the path. */
  | 'ahead-or-foreign';

export interface RecoveredState {
  stateBytes: Uint8Array;
  commitment: string;
  nullifier: string;
  leafIndex: string;
  balance: string;
  counter: number;
}

/** The record recovery compared with: written only if it is still this one. */
export type RecordSnapshot = { stateBytes: string; updatedAt: number } | null;

export type RecoveryFinding =
  | { kind: 'not-registered' }
  | { kind: 'registration-mismatch' }
  | { kind: 'registration-too-far' }
  | {
      kind: 'incomplete';
      reason: IncompleteReason;
      detail?: string;
      /** For `history-pruned`: the oldest block the node holds, and the leaves older than it. */
      pruned?: { oldestStateBlock: number; missingLeaves: string };
      progress: RecoveryProgress;
    }
  | {
      kind: 'found';
      recovered: RecoveredState;
      relation: LocalRelation;
      /** For `behind` and `behind-with-held`: how many updates the local state is behind. */
      behindBy?: number;
      snapshot: RecordSnapshot;
      replayed: number;
      /** Updates replayed from each source in this run and the runs it continued. */
      replayedFrom: Record<RecoverySourceName, number>;
      sourcesUsed: RecoverySourceName[];
      finalizedBlock: number;
      startedFrom: 'registration' | 'local';
      /** The start's leaf index (the registration's, or the saved state's). */
      startLeafIndex: string;
    };

/** What the dialog shows while a run goes on. */
export type RecoveryStep =
  | { step: 'registration' }
  | { step: 'replay'; source: RecoverySourceName; replayed: number }
  | { step: 'chain-index'; blocksRead: number; blocksKnown: number }
  | { step: 'checks' }
  | { step: 'done' };

// ============================================================================
// Conflicts with the local state (pure)
// ============================================================================

export function classifyLocal(input: {
  local:
    | { commitment: string; hasPending: boolean; shelved: number }
    | 'none'
    | 'unusable';
  recoveredCommitment: string;
  path: readonly string[];
}): LocalRelation {
  const { local, recoveredCommitment, path } = input;
  if (local === 'none' || local === 'unusable') return local;
  const commitment = local.commitment.toLowerCase();
  if (commitment === recoveredCommitment.toLowerCase()) {
    return local.hasPending ? 'same-with-pending' : 'same';
  }
  const at = path.findIndex((c) => c.toLowerCase() === commitment);
  if (at === -1 || at === path.length - 1) return 'ahead-or-foreign';
  return local.hasPending || local.shelved > 0 ? 'behind-with-held' : 'behind';
}

export type RecoveryAction = 'save' | 'keep' | 'confirm' | 'confirm-danger';

/** The conflict table: what recovery does with the local state it found. */
export function decideRecovery(
  relation: LocalRelation,
  mode: 'recover' | 'verify',
): RecoveryAction {
  if (mode === 'verify') return 'keep';
  switch (relation) {
    case 'none':
    case 'unusable':
    case 'behind':
      return 'save';
    case 'same':
    case 'same-with-pending':
      return 'keep';
    case 'behind-with-held':
      return 'confirm';
    case 'ahead-or-foreign':
      return 'confirm-danger';
  }
}

// ============================================================================
// Recovery (reads, replays, checks; writes nothing but step 0 and the leaf hint)
// ============================================================================

export interface RecoverAccountStateParams {
  polkadotApi: ApiPromise;
  dart: Pick<DartApi, 'historyStart' | 'historyApply'>;
  genesisHash: string;
  accountPublicKey: string;
  assetId: string;
  mode: 'recover' | 'verify';
  /** The indexer client, or null for the chain alone. */
  indexer: IndexerClient | null;
  resume?: RecoveryProgress;
  /** Shared by the assets of one run: one finalized block and one chain index. */
  finalized?: FinalizedBlock;
  chainSource?: ChainUpdateSource;
  onProgress?: (p: RecoveryStep) => void;
  signal?: AbortSignal;
  // Injected for tests; defaults as stateHealth.ts.
  readState?: (
    accountPublicKey: string,
    assetId: string,
  ) => AccountAssetStateRecord | null;
  restoreState?: (stateBytes: string) => AccountAssetState;
  loadLeaf?: typeof loadRegistrationLeaf;
  saveLeaf?: typeof saveRegistrationLeaf;
  resolve?: (params: {
    polkadotApi: ApiPromise;
    accountPublicKey: string;
    assetIds: string[];
  }) => Promise<StateHealthReport[]>;
  /** Replaces `indexerUpdateSource(indexer)`. */
  indexerSource?: UpdateSource;
}

/** The worker's `Locked`: the keys were locked while the run went on. */
export function isLockedError(err: unknown): boolean {
  return (
    !!err &&
    typeof err === 'object' &&
    (err as { code?: unknown }).code === 'Locked'
  );
}

/**
 * The start from a saved state: its committed state, if its commitment is the chain's leaf at
 * its leaf index at `F`. Built from a copy (a pending update is discarded on the copy only).
 */
async function localStart(
  record: AccountAssetStateRecord | null,
  restoreState: (stateBytes: string) => AccountAssetState,
  readLeaves: (indices: bigint[]) => Promise<(string | null)[]>,
): Promise<HistoryCheckpoint | null> {
  if (!record || record.leafIndex === null) return null;
  let checkpoint: HistoryCheckpoint;
  let state: AccountAssetState;
  try {
    state = restoreState(record.stateBytes);
  } catch {
    return null;
  }
  try {
    if (state.hasPendingState()) state.discardPendingState();
    const leafIndex = state.leafIndex();
    if (leafIndex === undefined) return null;
    checkpoint = {
      stateBytes: state.toBytes(),
      commitment: state.commitment().toLowerCase(),
      balance: state.balance().toString(),
      counter: state.counter(),
      nullifiers: state.upcomingNullifiers(HISTORY_BATCH),
      leafIndex: leafIndex.toString(),
    };
  } finally {
    state.free();
  }
  const [leaf] = await readLeaves([BigInt(checkpoint.leafIndex)]);
  return leaf?.toLowerCase() === checkpoint.commitment ? checkpoint : null;
}

/**
 * Rebuilds the account's state for the asset and checks it against the chain at one finalized
 * block. Returns what it found and how it relates to the saved state; never writes the state
 * (`applyRecovery` does).
 */
export async function recoverAccountState(
  params: RecoverAccountStateParams,
): Promise<RecoveryFinding> {
  const {
    polkadotApi,
    dart,
    genesisHash,
    accountPublicKey,
    assetId,
    mode,
    indexer,
    resume,
    onProgress,
    signal,
    readState = getAccountAssetState,
    restoreState = restoreAccountAssetState,
    loadLeaf = loadRegistrationLeaf,
    saveLeaf = saveRegistrationLeaf,
    resolve = resolveAccountStates,
  } = params;

  signal?.throwIfAborted();
  // Step 0: `resolveAccountStates` settles what it can (a landed pending update, a shelved one, a
  // registration's leaf index, or marks the record stale).
  if (!resume) {
    await resolve({ polkadotApi, accountPublicKey, assetIds: [assetId] });
    signal?.throwIfAborted();
  }

  const finalized =
    resume?.finalized ??
    params.finalized ??
    (await readFinalizedBlock(polkadotApi));
  const chainLeaves = chainLeavesReader(polkadotApi, finalized.hash);
  const chainSource =
    resume?.chainSource ??
    params.chainSource ??
    chainUpdateSource({
      polkadotApi,
      finalized,
      onProgress: (p) =>
        onProgress?.({
          step: 'chain-index',
          blocksRead: p.blocksRead,
          blocksKnown: p.blocksKnown,
        }),
    });

  let checkpoint: HistoryCheckpoint;
  let path: string[];
  let replayed: number;
  let startedFrom: 'registration' | 'local';
  let startLeafIndex: string;
  const replayedFrom: Record<RecoverySourceName, number> = {
    indexer: 0,
    chain: 0,
  };
  const progressOf = (): RecoveryProgress => ({
    checkpoint,
    path,
    replayed,
    startedFrom,
    startLeafIndex,
    finalized,
    chainSource,
  });

  onProgress?.({ step: 'registration' });
  if (resume) {
    ({ checkpoint, path, replayed, startedFrom, startLeafIndex } = resume);
  } else {
    const local =
      mode === 'recover'
        ? await localStart(
            readState(accountPublicKey, assetId),
            restoreState,
            chainLeaves,
          )
        : null;
    if (local) {
      checkpoint = local;
      startedFrom = 'local';
    } else {
      const found = await findChainRegistration({
        polkadotApi,
        dart,
        assetId: Number(assetId),
        accountPublicKey,
        knownLeafIndex: loadLeaf(genesisHash, accountPublicKey, assetId),
        finalized,
      });
      if (found.kind === 'not-registered') return { kind: 'not-registered' };
      if (found.kind === 'not-found') {
        return {
          kind: found.complete
            ? 'registration-mismatch'
            : 'registration-too-far',
        };
      }
      const registration: HistoryRegistration = found.registration;
      // Public; checked against the chain before each use.
      saveLeaf(genesisHash, accountPublicKey, assetId, registration.leafIndex);
      try {
        // No rounds: derives the registration state and checks it is the chain's leaf.
        const start = await walkAccountHistory({
          source: chainSource,
          dart,
          chainLeaves,
          assetId: Number(assetId),
          registration,
          finalizedNumber: finalized.number,
          maxRounds: 0,
        });
        if (!start.settled) return { kind: 'registration-mismatch' };
        checkpoint = start.settled.checkpoint;
      } catch (err) {
        if (err instanceof HistoryUnavailableError) {
          return { kind: 'registration-mismatch' };
        }
        throw err;
      }
      startedFrom = 'registration';
    }
    path = [checkpoint.commitment];
    replayed = 0;
    startLeafIndex = checkpoint.leafIndex;
  }

  let indexerSource: UpdateSource | null = params.indexerSource ?? null;
  if (!indexerSource && indexer) {
    // Loaded only when an indexer is used.
    const { indexerUpdateSource } = await import('./updateSource');
    indexerSource = indexerUpdateSource(indexer);
  }
  const sources = indexerSource ? [indexerSource, chainSource] : [chainSource];
  const sourcesUsed: RecoverySourceName[] = [];
  let chainFailure: ChainSourceFailure | undefined;
  let chainStop: string | undefined;
  let budgetHit = false;

  const finalChecks = async (): Promise<boolean> => {
    onProgress?.({ step: 'checks' });
    const nullifier = checkpoint.nullifiers[0];
    const [spent, [leaf]] = await Promise.all([
      queryNullifiersSpent({
        polkadotApi,
        nullifiers: [nullifier],
        at: finalized.hash,
      }),
      chainLeaves([BigInt(checkpoint.leafIndex)]),
    ]);
    return (
      spent.get(nullifier) === false &&
      leaf?.toLowerCase() === checkpoint.commitment
    );
  };

  let reached = false;
  try {
    // A state whose nullifier is unspent at F, and whose commitment is its leaf, is already
    // current: no source is asked for updates (the dialog then says nothing was looked up).
    reached = await finalChecks();
    for (const source of reached ? [] : sources) {
      signal?.throwIfAborted();
      sourcesUsed.push(source.name);
      try {
        for (;;) {
          if (replayed >= RECOVERY_MAX_UPDATES) {
            budgetHit = true;
            break;
          }
          onProgress?.({ step: 'replay', source: source.name, replayed });
          const result = await walkAccountHistory({
            source,
            dart,
            chainLeaves,
            assetId: Number(assetId),
            resume: checkpoint,
            finalizedNumber: finalized.number,
            // One round per call: the progress is kept after each round, so a lock or an
            // error loses at most one round.
            maxRounds: 1,
            onProgress: (rows) =>
              onProgress?.({
                step: 'replay',
                source: source.name,
                replayed: replayed + rows,
              }),
            signal,
          });
          signal?.throwIfAborted();
          // Only rows at or below F: a row above it is never part of a recovered state.
          const settled = result.settled;
          const progressed = !!settled && settled.rows > 0;
          if (settled) {
            const rows = result.rows.slice(0, settled.rows);
            path.push(...rows.map((r) => r.public.commitment.toLowerCase()));
            replayed += rows.length;
            replayedFrom[source.name] += rows.length;
            checkpoint = settled.checkpoint;
          }
          if (typeof result.end === 'object') {
            if (source.name === 'chain') chainStop = result.end.stopped;
            break;
          }
          if (result.end === 'latest') break;
          // A full round with no row at or below F (a source that dates its rows above F)
          // would repeat forever: leave this source, and the next one goes on from here.
          if (!progressed) break;
        }
      } catch (err) {
        if (isLockedError(err)) throw err;
        if (signal?.aborted) throw err;
        if (source.name === 'chain') {
          if (err instanceof ChainSourceError) chainFailure = err.failure;
          else throw err;
        }
        // An indexer that fails costs time only: the chain goes on from the checkpoint.
      }
      if (budgetHit) break;
      if (await finalChecks()) {
        reached = true;
        break;
      }
    }
  } catch (err) {
    if (isLockedError(err) && !signal?.aborted) {
      return { kind: 'incomplete', reason: 'locked', progress: progressOf() };
    }
    throw err;
  }

  if (!reached) {
    if (budgetHit) {
      return {
        kind: 'incomplete',
        reason: 'update-budget',
        progress: progressOf(),
      };
    }
    if (chainFailure) {
      return {
        kind: 'incomplete',
        reason: chainFailure.kind,
        ...(chainFailure.kind === 'history-pruned'
          ? {
              pruned: {
                oldestStateBlock: chainFailure.oldestStateBlock,
                missingLeaves: chainFailure.missingLeaves,
              },
            }
          : {}),
        progress: progressOf(),
      };
    }
    if (chainStop) {
      return {
        kind: 'incomplete',
        reason: 'row-refused',
        detail: chainStop,
        progress: progressOf(),
      };
    }
    return {
      kind: 'incomplete',
      reason: 'no-update-found',
      progress: progressOf(),
    };
  }

  // Compare with the record as it is now; `applyRecovery` writes only if it is still this one.
  const record = readState(accountPublicKey, assetId);
  const snapshot: RecordSnapshot = record
    ? { stateBytes: record.stateBytes, updatedAt: record.updatedAt }
    : null;
  let local: Parameters<typeof classifyLocal>[0]['local'] = 'none';
  if (record) {
    try {
      local = withRestoredState(
        record.stateBytes,
        (state) => ({
          commitment: state.commitment(),
          hasPending: state.hasPendingState(),
          shelved: record.shelved?.length ?? 0,
        }),
        restoreState,
      );
    } catch {
      local = 'unusable';
    }
  }
  const relation = classifyLocal({
    local,
    recoveredCommitment: checkpoint.commitment,
    path,
  });
  const behindBy =
    (relation === 'behind' || relation === 'behind-with-held') &&
    typeof local === 'object'
      ? path.length -
        1 -
        path.findIndex((c) => c === local.commitment.toLowerCase())
      : undefined;
  onProgress?.({ step: 'done' });
  return {
    kind: 'found',
    recovered: {
      stateBytes: checkpoint.stateBytes,
      commitment: checkpoint.commitment,
      nullifier: checkpoint.nullifiers[0],
      leafIndex: checkpoint.leafIndex,
      balance: checkpoint.balance,
      counter: checkpoint.counter,
    },
    relation,
    ...(behindBy !== undefined ? { behindBy } : {}),
    snapshot,
    replayed,
    replayedFrom,
    sourcesUsed,
    finalizedBlock: finalized.number,
    startedFrom,
    startLeafIndex,
  };
}

// ============================================================================
// The writer
// ============================================================================

export type ApplyResult =
  | { kind: 'saved'; record: AccountAssetStateRecord }
  | { kind: 'kept' }
  | { kind: 'needs-confirmation'; danger: boolean }
  /** The record is not the snapshot any more: run again. */
  | { kind: 'changed-meanwhile' }
  /** An action holds the state. */
  | { kind: 'in-use' };

/** Thrown, with nothing written, when the recovered bytes are not the recovered state. */
export class RecoveredStateMismatchError extends Error {
  constructor(detail: string) {
    super(`The recovered state does not match what was checked (${detail}).`);
    this.name = 'RecoveredStateMismatchError';
  }
}

/**
 * Saves a recovered state, following the conflict table. Synchronous: it re-reads the record
 * and writes with no `await` in between, and does nothing while an action holds the state.
 * The saved record carries no flags: `stale`, `pendingUnknown`, `pendingTx` and the shelf go.
 */
export function applyRecovery(params: {
  finding: Extract<RecoveryFinding, { kind: 'found' }>;
  accountPublicKey: string;
  assetId: string;
  mode: 'recover' | 'verify';
  confirmed?: boolean;
  readState?: (
    accountPublicKey: string,
    assetId: string,
  ) => AccountAssetStateRecord | null;
  persistState?: (record: AccountAssetStateRecord) => void;
  restoreState?: (stateBytes: string) => AccountAssetState;
  isLocked?: (accountPublicKey: string, assetId: string) => boolean;
}): ApplyResult {
  const {
    finding,
    accountPublicKey,
    assetId,
    mode,
    confirmed = false,
    readState = getAccountAssetState,
    persistState = saveAccountAssetState,
    restoreState = restoreAccountAssetState,
    isLocked = isStateLocked,
  } = params;
  if (isLocked(accountPublicKey, assetId)) return { kind: 'in-use' };
  const record = readState(accountPublicKey, assetId);
  const snapshot = finding.snapshot;
  const unchanged =
    record === null
      ? snapshot === null
      : snapshot !== null &&
        record.stateBytes === snapshot.stateBytes &&
        record.updatedAt === snapshot.updatedAt;
  if (!unchanged) return { kind: 'changed-meanwhile' };

  const action = decideRecovery(finding.relation, mode);
  if (action === 'keep') return { kind: 'kept' };
  if ((action === 'confirm' || action === 'confirm-danger') && !confirmed) {
    return { kind: 'needs-confirmation', danger: action === 'confirm-danger' };
  }

  const { recovered } = finding;
  const state = restoreState(base64Encode(recovered.stateBytes));
  try {
    // A registration state with no update after it: its leaf index was checked at F.
    if (state.leafIndex() === undefined) {
      state.setLeafIndex(BigInt(recovered.leafIndex));
    }
    if (state.commitment().toLowerCase() !== recovered.commitment) {
      throw new RecoveredStateMismatchError('commitment');
    }
    if (state.leafIndex()?.toString() !== recovered.leafIndex) {
      throw new RecoveredStateMismatchError('leaf index');
    }
    if (state.hasPendingState()) {
      throw new RecoveredStateMismatchError('pending update');
    }
    const saved = stateRecord({ version: 1, accountPublicKey, assetId }, state);
    persistState(saved);
    return { kind: 'saved', record: saved };
  } finally {
    state.free();
  }
}

// ============================================================================
// Which assets need recovery
// ============================================================================

/** The assets the chain lists for the account (`accountAssetRegistrations.keys(account)`). */
export async function listRegisteredAssetIds(
  polkadotApi: ApiPromise,
  accountPublicKey: string,
): Promise<string[]> {
  const keys =
    await polkadotApi.query.confidentialAssets.accountAssetRegistrations.keys(
      accountPublicKey,
    );
  return [...new Set(keys.map((k) => k.args[1].toString()))].sort(
    (a, b) => Number(a) - Number(b),
  );
}

/**
 * The assets the chain lists for the account (`accountAssetRegistrations.keys(account)`) that
 * have no usable state on this device: no record, bytes that don't decode, or a stale record.
 */
export async function listRecoverableAssets(params: {
  polkadotApi: ApiPromise;
  accountPublicKey: string;
  readState?: (
    accountPublicKey: string,
    assetId: string,
  ) => AccountAssetStateRecord | null;
  restoreState?: (stateBytes: string) => AccountAssetState;
}): Promise<string[]> {
  const {
    polkadotApi,
    accountPublicKey,
    readState = getAccountAssetState,
    restoreState = restoreAccountAssetState,
  } = params;
  const assetIds = await listRegisteredAssetIds(polkadotApi, accountPublicKey);
  return assetIds.filter((assetId) => {
    const record = readState(accountPublicKey, assetId);
    if (!record || record.stale) return true;
    try {
      restoreState(record.stateBytes).free();
      return false;
    } catch {
      return true;
    }
  });
}
