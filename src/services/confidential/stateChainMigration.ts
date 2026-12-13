/**
 * Moves the account asset states earlier builds saved with no genesis hash to the key of the
 * chain they belong to (`accountStateKey`), and binds the connected chain's states
 * (`bindStateChain`).
 *
 * A legacy record is moved to the connected chain only if that chain shows it is its own: its
 * committed state's commitment is the chain's `accountLeaves` at its leaf index. This is the
 * check `stateRecovery`'s `localStart` makes before it resumes from a saved state: one storage
 * read per record, all in one multi-query, and no keys needed. A commitment from another chain
 * can't be this chain's leaf at that index.
 *
 * Rules:
 * - A legacy record is never changed or overwritten. It is copied, as stored, to the chain's
 *   key, and removed only once the copy is written (`adoptLegacyAccountAssetState`). A record
 *   the chain's key already holds is never overwritten: the legacy copy then stays.
 * - A record that fails the check, or can't be checked (no leaf index yet, bytes this build
 *   can't decode, the node can't be read in time), stays as it is. On this chain the app then
 *   finds no state for it, as for any missing state.
 * - Once moved, a record is gone from the legacy keys: if two chains could both show it, the
 *   first one connected to takes it.
 */

import type { LegacyAccountAssetState } from '@/services/storage/assetStorage';
import {
  adoptLegacyAccountAssetState,
  bindStateChain,
  listLegacyAccountAssetStates,
} from '@/services/storage/assetStorage';
import type { ApiPromise } from '@polkadot/api';
import type { AccountAssetState } from '@polymesh/dart-wasm';
import { chainLeavesReader } from './chainRegistration';
import { restoreAccountAssetState } from './helpers';
import { withRestoredState } from './spendableState';

/** How long the leaf read may take before the records are left for the next page load. */
export const MIGRATION_TIMEOUT_MS = 15_000;

export interface MigrateLegacyAccountStatesParams {
  /** The connected chain's genesis hash. */
  genesisHash: string;
  /** Reads `confidentialAssets.accountLeaves` at these indices (`chainLeavesReader`). */
  readLeaves: (indices: bigint[]) => Promise<(string | null)[]>;
  restoreState?: (stateBytes: string) => AccountAssetState;
  timeoutMs?: number;
}

export interface LegacyMigrationSummary {
  /** Records moved to the chain's key. */
  adopted: number;
  /** Records left under their legacy key. */
  kept: number;
}

/** The committed state's leaf: its leaf index and commitment, or null (none, or undecodable). */
function committedLeaf(
  legacy: LegacyAccountAssetState,
  restoreState: (stateBytes: string) => AccountAssetState,
): { leafIndex: bigint; commitment: string } | null {
  if (legacy.record.leafIndex === null) return null;
  try {
    return withRestoredState(
      legacy.record.stateBytes,
      (state) => {
        // On this copy only: the record is copied as stored.
        if (state.hasPendingState()) state.discardPendingState();
        const leafIndex = state.leafIndex();
        return leafIndex === undefined
          ? null
          : { leafIndex, commitment: state.commitment().toLowerCase() };
      },
      restoreState,
    );
  } catch {
    return null;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`No answer within ${ms} ms`)),
      ms,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Moves the legacy records the chain shows are its own. Never throws. */
export async function migrateLegacyAccountStates(
  params: MigrateLegacyAccountStatesParams,
): Promise<LegacyMigrationSummary> {
  const {
    genesisHash,
    readLeaves,
    restoreState = restoreAccountAssetState,
    timeoutMs = MIGRATION_TIMEOUT_MS,
  } = params;
  let legacy: LegacyAccountAssetState[];
  try {
    legacy = listLegacyAccountAssetStates();
  } catch (error) {
    console.warn('Could not list the saved account states to move:', error);
    return { adopted: 0, kept: 0 };
  }
  if (legacy.length === 0) return { adopted: 0, kept: 0 };

  const checkable = legacy.flatMap((l) => {
    const leaf = committedLeaf(l, restoreState);
    return leaf ? [{ legacy: l, ...leaf }] : [];
  });
  let leaves: (string | null)[] = [];
  if (checkable.length > 0) {
    try {
      leaves = await withTimeout(
        readLeaves(checkable.map((c) => c.leafIndex)),
        timeoutMs,
      );
    } catch (error) {
      console.warn(
        'Could not check the saved account states against the chain; they stay as they are:',
        error,
      );
      return { adopted: 0, kept: legacy.length };
    }
  }

  let adopted = 0;
  checkable.forEach((c, i) => {
    if (leaves[i]?.toLowerCase() !== c.commitment) return;
    try {
      if (adoptLegacyAccountAssetState(genesisHash, c.legacy) === 'adopted') {
        adopted++;
      }
    } catch (error) {
      console.warn('Could not move a saved account state:', error);
    }
  });
  const summary = { adopted, kept: legacy.length - adopted };
  console.info(
    `Saved account states without a network: ${summary.adopted} moved to this chain, ${summary.kept} left as they are.`,
  );
  return summary;
}

/**
 * Called once the app is connected: moves the legacy states this chain shows are its own, then
 * binds the chain's states. Never throws.
 */
export async function openAccountStateStorage(
  polkadotApi: ApiPromise,
  genesisHash: string,
): Promise<void> {
  await migrateLegacyAccountStates({
    genesisHash,
    readLeaves: chainLeavesReader(polkadotApi),
  });
  bindStateChain(genesisHash);
}
