/**
 * State health: the stale-state check, and the resolver of unknown outcomes
 *
 * A saved `AccountAssetState` is current while the chain has not recorded its nullifier
 * (`nullifier()`) in `confidentialAssets.accountStateCommitmentNullifiers`
 * (`queryNullifiersSpent`, bucketed). A spent nullifier with no pending update to explain it
 * means another device or a restored backup moved the state on: the record is marked `stale`
 * and proofs are refused (`assertStateCurrent`, `assertSpendable`).
 *
 * The resolver is the dart-wasm README "Pending state" third case: "the outcome is unknown:
 * keep the pending state, look up the proof's nullifier, commit if it landed, discard once you
 * know it didn't". It commits with `commitPendingState(leafIndex, pendingCommitment())` at the
 * leaf the chain inserted (`findAccountLeaves` over `confidentialAssets.accountLeaves`), which
 * needs no keys, so it runs while the key is locked. Every read is at the finalized head.
 *
 * A pending update is discarded only when one of these holds at the finalized block `F`, with
 * the nullifier unspent at `F`:
 *
 * | Rule | Condition | Why it is safe | After discard |
 * | --- | --- | --- | --- |
 * | R0 never signed | `awaitingSignature` and no action holds the state | No signature exists, so nothing was sent. | Nothing kept. |
 * | R1 era ended | `F.number ≥ pendingTx.mortalUntilBlock` | The signed extrinsic can only be in a block below its era's death. Every such block is finalized at `F`, and the nullifier is unspent there, so that extrinsic is not on chain and can never be. | The update is shelved unless R2 also holds. |
 * | R2 proof expired | `rootBlock ≤ F.number` and the proof's root is pruned (`accountCurveTreeRoots(rootBlock)` is `None` at `F`), or `F.now − root.timestamp > maxAccountCurveTreeRootAge` | No extrinsic carrying this proof can succeed any more (`CurveTreeRootNotFound`). Chain time only moves forward. | Nothing kept. |
 *
 * The proof's root block is read at the best head when the proof is built, so it can be above
 * `F`. Its root is then absent at `F` because that block isn't finalized yet, not because it was
 * pruned: such a proof is not expired.
 *
 * A refusal that `signAndWatch` saw in a block not finalized yet is settled at once, but that
 * block can be retracted and the extrinsic succeed on another fork, so `settleRecord` shelves
 * the discarded update too (a refusal seen at finality shelves nothing).
 *
 * R1 alone is not absolute for leg proofs: a direct leg proof is not bound to its submitter, so
 * anyone who saw the extrinsic could submit the same proof until R2. That is why R1 shelves:
 * the shelved bytes are restored and committed if their commitment later turns up as a leaf.
 *
 * Records flagged before `pendingTx` existed (legacy) are discarded by R2 on the record's age:
 * `F.now − updatedAt > maxAccountCurveTreeRootAge + 1 h` (device clock against chain time).
 *
 * No indexer is used: everything comes from the node.
 */

import {
  deleteAccountAssetState,
  getAccountAssetState,
  listAccountAssetStates,
  saveAccountAssetState,
} from '@/services/storage/assetStorage';
import type {
  AccountAssetStateRecord,
  PendingTxInfo,
  ShelvedUpdate,
} from '@/types/asset';
import { errorText, isDartError } from '@/utils/error';
import type { ApiPromise } from '@polkadot/api';
import type { AccountAssetState } from '@polymesh/dart-wasm';
import { findAccountLeaves, leafSearchedFor } from './accountLeafLookup';
import type { FinalizedBlock } from './finalizedBlock';
import { readFinalizedBlock } from './finalizedBlock';
import { MAX_SHELVED, restoreAccountAssetState, stateRecord } from './helpers';
import { queryNullifiersSpent } from './nullifierSpent';
import { withRestoredState } from './spendableState';
import { StateStaleError } from './stateErrors';
import { isStateLocked } from './stateLock';

/** Legacy records: how much longer than the proof's maximum root age their age must be. */
export const LEGACY_AGE_MARGIN_MS = 3_600_000n;

// ============================================================================
// Reports
// ============================================================================

/** What the public chain holds about this state. Plain JSON: no bigint. */
export interface ChainSight {
  nullifier: string;
  nullifierSpent: boolean;
  /** The current state's commitment (the leaf the chain holds for it). */
  commitment: string;
  pendingCommitment?: string;
  /** Decimal string; set when the pending (or shelved) commitment is a leaf. */
  pendingLeafIndex?: string;
  checkedAtBlock: number;
}

export type StateHealthStatus = 'current' | 'pending' | 'stale' | 'unchecked';
export type HealthResolution =
  | 'none'
  | 'committed'
  | 'restoredAndCommitted'
  | 'discarded'
  | 'leafIndexSet'
  | 'removed'
  | 'markedStale';
/**
 * `scan`: the leaf this record needs is below the leaves a check reads (`LEAF_SCAN_MAX` from the
 * tip). The tree only grows, so checking again can't find it: the UI doesn't poll for it.
 */
export type HealthWait = 'eraEnd' | 'proofExpiry' | 'scan';

export interface StateHealthReport {
  assetId: string;
  status: StateHealthStatus;
  resolution: HealthResolution;
  sight?: ChainSight;
  waitingFor?: HealthWait;
  /** For `eraEnd`: the block from which the pending update is discarded if still not on chain. */
  discardAtBlock?: number;
  /** For `proofExpiry`: `maxAccountCurveTreeRootAge` in ms. */
  proofMaxAgeMs?: number;
  /**
   * For `discarded`: why. `eraEnded` shelves the update (R1); `neverSigned` (R0) and
   * `proofExpired` (R2, or a legacy record's age) don't.
   */
  discardReason?: 'neverSigned' | 'eraEnded' | 'proofExpired';
  /** For `committed`, `restoredAndCommitted`, `leafIndexSet`: the leaf index (decimal). */
  leafIndex?: string;
  /** The record now in storage, or null if it was removed or can't be decoded. */
  record: AccountAssetStateRecord | null;
  error?: string;
}

/** A report without its record: what the UI keeps (plain values only). */
export type StateHealthView = Omit<StateHealthReport, 'record'>;

// ============================================================================
// Rules
// ============================================================================

export interface HealthFacts {
  hasPending: boolean;
  leafIndexSet: boolean;
  awaitingSignature: boolean;
  nullifierSpent: boolean;
  pendingLeafIndex?: bigint;
  shelvedLeaf?: { entry: number; leafIndex: bigint };
  /** Registration states only (`leafIndexSet` false). */
  registered?: boolean;
  registrationLeafIndex?: bigint;
  scanComplete: boolean;
  finalizedBlock: number;
  mortalUntilBlock?: number;
  proofExpired: boolean;
}

export type HealthDecision =
  | { do: 'nothing' }
  | { do: 'commit'; leafIndex: bigint }
  | { do: 'restoreShelved'; entry: number; leafIndex: bigint }
  | { do: 'discard'; shelve: boolean }
  | { do: 'setLeafIndex'; leafIndex: bigint }
  | { do: 'remove' }
  | { do: 'markStale' }
  | { do: 'wait'; waitingFor: HealthWait; discardAtBlock?: number };

/**
 * Pure. The whole rule table lives here: A1–A10 for a registered state (leaf index set), B1–B8
 * for a registration state (no leaf index; it never has a pending update).
 */
export function decideHealth(facts: HealthFacts): HealthDecision {
  const eraEnded =
    facts.mortalUntilBlock !== undefined &&
    facts.finalizedBlock >= facts.mortalUntilBlock;

  if (facts.leafIndexSet) {
    if (facts.nullifierSpent) {
      // A1: the pending update landed.
      if (facts.hasPending && facts.pendingLeafIndex !== undefined) {
        return { do: 'commit', leafIndex: facts.pendingLeafIndex };
      }
      // A2: a shelved update landed after it was discarded.
      if (facts.shelvedLeaf) {
        return {
          do: 'restoreShelved',
          entry: facts.shelvedLeaf.entry,
          leafIndex: facts.shelvedLeaf.leafIndex,
        };
      }
      // A3: the leaf may be further back than the scan reads (nothing changes, not polled).
      if (!facts.scanComplete) return { do: 'wait', waitingFor: 'scan' };
      // A4: spent by an update this device doesn't hold.
      return { do: 'markStale' };
    }
    // A5
    if (!facts.hasPending) return { do: 'nothing' };
    // A6 (R0): never signed.
    if (facts.awaitingSignature) return { do: 'discard', shelve: false };
    // A7 (R2): the proof can no longer be accepted.
    if (facts.proofExpired) return { do: 'discard', shelve: false };
    // A8 (R1): the extrinsic can no longer be included.
    if (eraEnded) return { do: 'discard', shelve: true };
    // A9
    if (facts.mortalUntilBlock !== undefined) {
      return {
        do: 'wait',
        waitingFor: 'eraEnd',
        discardAtBlock: facts.mortalUntilBlock,
      };
    }
    // A10
    return { do: 'wait', waitingFor: 'proofExpiry' };
  }

  // B1: the registration landed and the state moved on.
  if (facts.nullifierSpent) return { do: 'markStale' };
  if (facts.registered) {
    // B2
    if (facts.registrationLeafIndex !== undefined) {
      return { do: 'setLeafIndex', leafIndex: facts.registrationLeafIndex };
    }
    // B3
    if (!facts.scanComplete) return { do: 'wait', waitingFor: 'scan' };
    // B4
    return { do: 'markStale' };
  }
  // B5: never signed.
  if (facts.awaitingSignature) return { do: 'remove' };
  // B6: the extrinsic can no longer be included.
  if (eraEnded) return { do: 'remove' };
  // B7
  if (facts.mortalUntilBlock !== undefined) {
    return {
      do: 'wait',
      waitingFor: 'eraEnd',
      discardAtBlock: facts.mortalUntilBlock,
    };
  }
  // B8 (legacy): the row keeps "Register again" and Remove.
  return { do: 'wait', waitingFor: 'eraEnd' };
}

// ============================================================================
// Resolver
// ============================================================================

export interface ResolveAccountStatesParams {
  polkadotApi: ApiPromise;
  accountPublicKey: string;
  /** Default: every stored record of the account. */
  assetIds?: readonly string[];
  listStates?: (accountPublicKey: string) => AccountAssetStateRecord[];
  readState?: (
    accountPublicKey: string,
    assetId: string,
  ) => AccountAssetStateRecord | null;
  persistState?: (record: AccountAssetStateRecord) => void;
  removeState?: (accountPublicKey: string, assetId: string) => void;
  restoreState?: (stateBytes: string) => AccountAssetState;
}

/** What one decoded record says, read before its state is freed. */
interface Snapshot {
  record: AccountAssetStateRecord;
  nullifier: string;
  commitment: string;
  pendingCommitment?: string;
  hasPending: boolean;
  leafIndex?: bigint;
}

/** What the chain says about the snapshots, all at one finalized block. */
interface ChainView {
  finalized: FinalizedBlock;
  maxAge: bigint;
  spent: Map<string, boolean>;
  /** Registration states: registered at the finalized block, by asset ID. */
  registered: Map<string, boolean>;
  leaves: Map<string, bigint>;
  /**
   * By asset ID: false when a leaf this record needs is neither found nor ruled out, because it
   * is below the leaves the scan reads (`LEAF_SCAN_MAX` from the tip).
   */
  scanComplete: Map<string, boolean>;
  /** Unspent states with a pending update: whether its proof expired, by asset ID. */
  pendingExpired: Map<string, boolean>;
  /** Shelf entries whose proof expired, by asset ID and entry index. */
  shelfExpired: Map<string, Set<number>>;
}

/** A library error's code, else the raw message. */
function errorCodeOrText(err: unknown): string {
  if (isDartError(err)) return err.code;
  return errorText(err);
}

/** The stored flags as a health status, for a record the resolver doesn't touch. */
function storedStatus(record: AccountAssetStateRecord): StateHealthStatus {
  if (record.stale) return 'stale';
  if (record.pendingUnknown) return 'pending';
  return 'unchecked';
}

/**
 * Checks the account's saved states against the finalized chain and resolves what it can (see
 * the rule table in this file's header). One finalized block, one bucketed nullifier query, one
 * registrations read and one leaf scan for all records, so call it once for many assets rather
 * than per asset. Never throws for a chain error: those records come back `unchecked`, unchanged.
 *
 * Reads `confidentialAssets.accountStateCommitmentNullifiers`, `accountAssetRegistrations`,
 * `accountLeaves`, `nextAccountLeafIndex`, `accountCurveTreeRoots` and the constant
 * `maxAccountCurveTreeRootAge`. Writes only through `persistState` / `removeState`, each
 * immediately after re-reading the record (no `await` in between), and skips a record an
 * action holds (`isStateLocked`) or that changed since it was read.
 */
export async function resolveAccountStates(
  params: ResolveAccountStatesParams,
): Promise<StateHealthReport[]> {
  const first = await resolveRound(params, params.assetIds);
  const advanced = first
    .filter((r) =>
      ['committed', 'restoredAndCommitted', 'leafIndexSet'].includes(
        r.resolution,
      ),
    )
    .map((r) => r.assetId);
  if (advanced.length === 0) return first;

  // Second round: the new state's nullifier is checked too.
  const second = new Map(
    (await resolveRound(params, advanced)).map((r) => [r.assetId, r]),
  );
  return first.map((report) => {
    const next = second.get(report.assetId);
    if (!next) return report;
    return {
      ...next,
      resolution:
        next.resolution !== 'none' ? next.resolution : report.resolution,
      leafIndex: next.leafIndex ?? report.leafIndex,
    };
  });
}

async function resolveRound(
  params: ResolveAccountStatesParams,
  assetIds: readonly string[] | undefined,
): Promise<StateHealthReport[]> {
  const {
    polkadotApi,
    accountPublicKey,
    listStates = listAccountAssetStates,
    restoreState = restoreAccountAssetState,
  } = params;

  // 1. Snapshot.
  const wantedIds = assetIds ? new Set(assetIds) : undefined;
  const records = listStates(accountPublicKey).filter(
    (r) => !wantedIds || wantedIds.has(r.assetId),
  );
  const reports = new Map<string, StateHealthReport>();
  const snapshots: Snapshot[] = [];
  for (const record of records) {
    if (isStateLocked(accountPublicKey, record.assetId)) {
      reports.set(record.assetId, {
        assetId: record.assetId,
        status: storedStatus(record),
        resolution: 'none',
        record,
      });
      continue;
    }
    let state: AccountAssetState;
    try {
      state = restoreState(record.stateBytes);
    } catch (err) {
      reports.set(record.assetId, {
        assetId: record.assetId,
        status: 'unchecked',
        resolution: 'none',
        record: null,
        error: errorCodeOrText(err),
      });
      continue;
    }
    try {
      const pendingCommitment = state.pendingCommitment();
      snapshots.push({
        record,
        nullifier: state.nullifier(),
        commitment: state.commitment(),
        ...(pendingCommitment ? { pendingCommitment } : {}),
        hasPending: state.hasPendingState(),
        leafIndex: state.leafIndex(),
      });
    } catch (err) {
      reports.set(record.assetId, {
        assetId: record.assetId,
        status: 'unchecked',
        resolution: 'none',
        record: null,
        error: errorCodeOrText(err),
      });
    } finally {
      state.free();
    }
  }

  if (snapshots.length > 0) {
    // 2. Chain reads.
    let view: ChainView;
    try {
      view = await readChain(polkadotApi, accountPublicKey, snapshots);
    } catch (err) {
      const error = errorCodeOrText(err);
      for (const s of snapshots) {
        reports.set(s.record.assetId, {
          assetId: s.record.assetId,
          status: 'unchecked',
          resolution: 'none',
          record: s.record,
          error,
        });
      }
      return records
        .map((r) => reports.get(r.assetId))
        .filter((r): r is StateHealthReport => !!r);
    }

    // 3. Apply.
    for (const snapshot of snapshots) {
      reports.set(snapshot.record.assetId, applyOne(params, snapshot, view));
    }
  }

  return records
    .map((r) => reports.get(r.assetId))
    .filter((r): r is StateHealthReport => !!r);
}

async function readChain(
  polkadotApi: ApiPromise,
  accountPublicKey: string,
  snapshots: Snapshot[],
): Promise<ChainView> {
  const finalized = await readFinalizedBlock(polkadotApi);
  const at = finalized.hash;
  const apiAt = await polkadotApi.at(at);
  const maxAge =
    polkadotApi.consts.confidentialAssets.maxAccountCurveTreeRootAge.toBigInt();

  const spent = await queryNullifiersSpent({
    polkadotApi,
    nullifiers: [...new Set(snapshots.map((s) => s.nullifier))],
    at,
  });

  const registrations = snapshots.filter((s) => s.leafIndex === undefined);
  const registered = new Map<string, boolean>();
  if (registrations.length > 0) {
    const flags =
      await apiAt.query.confidentialAssets.accountAssetRegistrations.multi(
        registrations.map((s) => [accountPublicKey, Number(s.record.assetId)]),
      );
    registrations.forEach((s, i) =>
      registered.set(s.record.assetId, flags[i].isTrue),
    );
  }

  // The commitments whose leaf index is needed, each with the lowest leaf it can be at.
  const wanted: { assetId: string; commitment: string; lowest: bigint }[] = [];
  for (const s of snapshots) {
    const isSpent = spent.get(s.nullifier) === true;
    const want = (commitment: string, lowest: bigint) =>
      wanted.push({ assetId: s.record.assetId, commitment, lowest });
    if (s.leafIndex !== undefined && isSpent) {
      if (s.hasPending && s.pendingCommitment) {
        want(s.pendingCommitment, s.leafIndex + 1n);
      }
      for (const entry of s.record.shelved ?? []) {
        want(entry.commitment, s.leafIndex + 1n);
      }
    } else if (
      s.leafIndex === undefined &&
      !isSpent &&
      registered.get(s.record.assetId)
    ) {
      want(s.commitment, 0n);
    }
  }
  let leaves = new Map<string, bigint>();
  const scanComplete = new Map<string, boolean>();
  if (wanted.length > 0) {
    const from = wanted.reduce(
      (low, w) => (w.lowest < low ? w.lowest : low),
      wanted[0].lowest,
    );
    const scan = await findAccountLeaves({
      polkadotApi,
      commitments: [...new Set(wanted.map((w) => w.commitment))],
      fromLeafIndex: from,
      at,
    });
    leaves = scan.found;
    for (const w of wanted) {
      const searched = leafSearchedFor(scan, w.commitment, w.lowest);
      scanComplete.set(
        w.assetId,
        (scanComplete.get(w.assetId) ?? true) && searched,
      );
    }
  }

  // Proof expiry (R2), for pending updates of unspent states and for every shelf entry.
  const rootBlocks = new Set<number>();
  for (const s of snapshots) {
    if (
      s.hasPending &&
      spent.get(s.nullifier) !== true &&
      s.record.pendingTx?.rootBlock != null
    ) {
      rootBlocks.add(s.record.pendingTx.rootBlock);
    }
    for (const entry of s.record.shelved ?? []) {
      if (entry.rootBlock !== null) rootBlocks.add(entry.rootBlock);
    }
  }
  const rootList = [...rootBlocks];
  const roots = await Promise.all(
    rootList.map((block) =>
      apiAt.query.confidentialAssets.accountCurveTreeRoots(block),
    ),
  );
  const rootExpired = new Map<number, boolean>();
  rootList.forEach((block, i) => {
    const root = roots[i];
    if (root.isNone) {
      // Absent at F: pruned if its block is finalized, otherwise not finalized yet (the proof
      // was built at the best head).
      rootExpired.set(block, block <= finalized.number);
      return;
    }
    rootExpired.set(
      block,
      finalized.now - root.unwrap().timestamp.timestamp.toBigInt() > maxAge,
    );
  });
  /** Legacy rule (no root block): the device-clock age against chain time, plus a margin. */
  const agedOut = (savedAt: number) =>
    finalized.now - BigInt(savedAt) > maxAge + LEGACY_AGE_MARGIN_MS;

  const pendingExpired = new Map<string, boolean>();
  const shelfExpired = new Map<string, Set<number>>();
  for (const s of snapshots) {
    const id = s.record.assetId;
    if (s.hasPending && spent.get(s.nullifier) !== true) {
      const tx = s.record.pendingTx;
      pendingExpired.set(
        id,
        tx
          ? tx.rootBlock !== null && rootExpired.get(tx.rootBlock) === true
          : agedOut(s.record.updatedAt),
      );
    }
    const expired = new Set<number>();
    (s.record.shelved ?? []).forEach((entry, i) => {
      const gone =
        entry.rootBlock !== null
          ? rootExpired.get(entry.rootBlock) === true
          : agedOut(entry.shelvedAt);
      if (gone) expired.add(i);
    });
    shelfExpired.set(id, expired);
  }

  return {
    finalized,
    maxAge,
    spent,
    registered,
    leaves,
    scanComplete,
    pendingExpired,
    shelfExpired,
  };
}

/** Builds the facts of one snapshot, decides, and applies the decision. Synchronous. */
function applyOne(
  params: ResolveAccountStatesParams,
  snapshot: Snapshot,
  view: ChainView,
): StateHealthReport {
  const {
    accountPublicKey,
    readState = getAccountAssetState,
    persistState = saveAccountAssetState,
    removeState = deleteAccountAssetState,
    restoreState = restoreAccountAssetState,
  } = params;
  const { record } = snapshot;
  const assetId = record.assetId;
  const nullifierSpent = view.spent.get(snapshot.nullifier) === true;
  const pendingLeafIndex =
    nullifierSpent && snapshot.hasPending && snapshot.pendingCommitment
      ? view.leaves.get(snapshot.pendingCommitment)
      : undefined;
  let shelvedLeaf: HealthFacts['shelvedLeaf'];
  if (nullifierSpent && snapshot.leafIndex !== undefined) {
    (record.shelved ?? []).forEach((entry, i) => {
      const leaf = view.leaves.get(entry.commitment);
      if (leaf !== undefined && !shelvedLeaf) {
        shelvedLeaf = { entry: i, leafIndex: leaf };
      }
    });
  }
  const isRegistration = snapshot.leafIndex === undefined;
  const registrationLeafIndex =
    isRegistration && !nullifierSpent
      ? view.leaves.get(snapshot.commitment)
      : undefined;

  const facts: HealthFacts = {
    hasPending: snapshot.hasPending,
    leafIndexSet: !isRegistration,
    awaitingSignature: !!record.pendingUnknown && !!record.awaitingSignature,
    nullifierSpent,
    ...(pendingLeafIndex !== undefined ? { pendingLeafIndex } : {}),
    ...(shelvedLeaf ? { shelvedLeaf } : {}),
    ...(isRegistration
      ? { registered: view.registered.get(assetId) === true }
      : {}),
    ...(registrationLeafIndex !== undefined ? { registrationLeafIndex } : {}),
    scanComplete: view.scanComplete.get(assetId) ?? true,
    finalizedBlock: view.finalized.number,
    ...(record.pendingTx?.mortalUntilBlock !== undefined
      ? { mortalUntilBlock: record.pendingTx.mortalUntilBlock }
      : {}),
    proofExpired: view.pendingExpired.get(assetId) === true,
  };
  const decision = decideHealth(facts);

  const leafForSight = pendingLeafIndex ?? shelvedLeaf?.leafIndex;
  const sight: ChainSight = {
    nullifier: snapshot.nullifier,
    nullifierSpent,
    commitment: snapshot.commitment,
    ...(snapshot.pendingCommitment
      ? { pendingCommitment: snapshot.pendingCommitment }
      : {}),
    ...(leafForSight !== undefined
      ? { pendingLeafIndex: leafForSight.toString() }
      : {}),
    checkedAtBlock: view.finalized.number,
  };
  const base = { assetId, sight };

  // Re-read and save with no await in between. A record that an action holds or that changed
  // since the snapshot is reported without a sight (the sight is of the old bytes), so the UI
  // keeps its last view rather than pairing that sight with an unrelated status.
  if (isStateLocked(accountPublicKey, assetId)) {
    return {
      assetId,
      status: storedStatus(record),
      resolution: 'none',
      record,
    };
  }
  const stored = readState(accountPublicKey, assetId);
  if (
    !stored ||
    stored.stateBytes !== record.stateBytes ||
    stored.updatedAt !== record.updatedAt
  ) {
    return {
      assetId,
      status: stored ? storedStatus(stored) : 'unchecked',
      resolution: 'none',
      record: stored,
    };
  }

  // Shelf pruning on every save: drop expired entries, keep the newest MAX_SHELVED.
  const expired = view.shelfExpired.get(assetId) ?? new Set<number>();
  const kept = (record.shelved ?? []).filter((_, i) => !expired.has(i));
  const shelfPruned = kept.length !== (record.shelved ?? []).length;
  const pruneShelf = (shelf: ShelvedUpdate[]) => shelf.slice(-MAX_SHELVED);

  try {
    switch (decision.do) {
      case 'commit': {
        const next = withRestoredState(
          record.stateBytes,
          (state) => {
            state.commitPendingState(
              decision.leafIndex,
              snapshot.pendingCommitment!,
            );
            return stateRecord(record, state);
          },
          restoreState,
        );
        persistState(next);
        return {
          ...base,
          status: 'current',
          resolution: 'committed',
          leafIndex: decision.leafIndex.toString(),
          record: next,
        };
      }
      case 'restoreShelved': {
        const entry = record.shelved![decision.entry];
        const next = withRestoredState(
          entry.stateBytes,
          (state) => {
            state.commitPendingState(decision.leafIndex, entry.commitment);
            return stateRecord(record, state);
          },
          restoreState,
        );
        persistState(next);
        return {
          ...base,
          status: 'current',
          resolution: 'restoredAndCommitted',
          leafIndex: decision.leafIndex.toString(),
          record: next,
        };
      }
      case 'discard': {
        let shelf = kept;
        if (decision.shelve) {
          const pendingTx = requirePendingTx(record);
          shelf = [
            ...kept,
            {
              stateBytes: record.stateBytes,
              commitment: snapshot.pendingCommitment!,
              kind: pendingTx.kind,
              rootBlock: pendingTx.rootBlock,
              shelvedAt: Date.now(),
            },
          ];
        }
        const next = withRestoredState(
          record.stateBytes,
          (state) => {
            state.discardPendingState();
            return stateRecord(record, state, { shelved: pruneShelf(shelf) });
          },
          restoreState,
        );
        persistState(next);
        return {
          ...base,
          status: 'current',
          resolution: 'discarded',
          discardReason: decision.shelve
            ? 'eraEnded'
            : facts.awaitingSignature
              ? 'neverSigned'
              : 'proofExpired',
          record: next,
        };
      }
      case 'setLeafIndex': {
        const next = withRestoredState(
          record.stateBytes,
          (state) => {
            state.setLeafIndex(decision.leafIndex);
            return stateRecord(record, state);
          },
          restoreState,
        );
        persistState(next);
        return {
          ...base,
          status: 'current',
          resolution: 'leafIndexSet',
          leafIndex: decision.leafIndex.toString(),
          record: next,
        };
      }
      case 'remove':
        removeState(accountPublicKey, assetId);
        return {
          ...base,
          status: 'current',
          resolution: 'removed',
          record: null,
        };
      case 'markStale': {
        // Unchanged except `stale` (bytes, flags, pendingTx and shelf kept; age kept too).
        const next: AccountAssetStateRecord = {
          ...record,
          stale: true,
          ...(shelfPruned ? { shelved: pruneShelf(kept) } : {}),
        };
        if (next.shelved?.length === 0) delete next.shelved;
        if (!record.stale || shelfPruned) persistState(next);
        return {
          ...base,
          status: 'stale',
          resolution: record.stale ? 'none' : 'markedStale',
          record: next,
        };
      }
      case 'nothing':
      case 'wait': {
        // Unspent at a finalized block means not stale. Keep `updatedAt`: the legacy rule
        // measures a record's age from it.
        let next = record;
        if (record.stale || shelfPruned) {
          next = { ...record, shelved: pruneShelf(kept) };
          delete next.stale;
          if (next.shelved?.length === 0) delete next.shelved;
          persistState(next);
        }
        if (decision.do === 'nothing') {
          return {
            ...base,
            status: 'current',
            resolution: 'none',
            record: next,
          };
        }
        return {
          ...base,
          status: 'pending',
          resolution: 'none',
          waitingFor: decision.waitingFor,
          ...(decision.discardAtBlock !== undefined
            ? { discardAtBlock: decision.discardAtBlock }
            : {}),
          ...(decision.waitingFor === 'proofExpiry'
            ? { proofMaxAgeMs: Number(view.maxAge) }
            : {}),
          record: next,
        };
      }
    }
  } catch (err) {
    // A library error (it should not happen: the commitment was matched) or a failed save:
    // storage stays as it was.
    return {
      ...base,
      status: 'unchecked',
      resolution: 'none',
      record,
      error: errorCodeOrText(err),
    };
  }
}

/**
 * Only rule A8 shelves, and it needs `pendingTx.mortalUntilBlock`, so a record without
 * `pendingTx` (legacy, discarded only by A7) never reaches here.
 */
function requirePendingTx(record: AccountAssetStateRecord): PendingTxInfo {
  if (!record.pendingTx) {
    throw new Error(
      'A pending update is shelved only with its transaction info.',
    );
  }
  return record.pendingTx;
}

// ============================================================================
// Before a proof
// ============================================================================

export interface AssertStateCurrentParams {
  polkadotApi: ApiPromise;
  record: AccountAssetStateRecord;
  state: Pick<AccountAssetState, 'nullifier'>;
  persistState: (record: AccountAssetStateRecord) => void;
}

/**
 * Call before building any proof, after `assertSpendable`. One finalized-head read and one
 * bucket query of `confidentialAssets.accountStateCommitmentNullifiers` for `state.nullifier()`.
 * If the nullifier is spent: persists the record with `stale: true` and throws
 * `StateStaleError`. A chain error is rethrown (no proof is built).
 */
export async function assertStateCurrent(
  params: AssertStateCurrentParams,
): Promise<void> {
  const { polkadotApi, record, state, persistState } = params;
  const nullifier = state.nullifier();
  const finalized = await readFinalizedBlock(polkadotApi);
  const spent = await queryNullifiersSpent({
    polkadotApi,
    nullifiers: [nullifier],
    at: finalized.hash,
  });
  if (spent.get(nullifier)) {
    persistState({ ...record, stale: true });
    throw new StateStaleError();
  }
}
