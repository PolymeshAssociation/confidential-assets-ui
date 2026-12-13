/**
 * Account leaf lookup
 *
 * Finds the leaf index of an account state commitment (`AccountAssetState.commitment()` or
 * `pendingCommitment()`) in `confidentialAssets.accountLeaves`, bounded by
 * `confidentialAssets.nextAccountLeafIndex`. The leaf index is what `commitPendingState` and
 * `setLeafIndex` take. This is step 3 of the library's RECOVERY.md ("the chain's leaf at the
 * index must be the commitment") done from chain state alone, with no indexer and no archive
 * node.
 *
 * The tree is append-only: a state's next leaf is always above its current one. The scan reads
 * back from the tip in chunks aligned to `LEAF_SCAN_CHUNK`, so a recent leaf is found in the
 * first read.
 */

import { leafIndexRange } from '@/utils/curveTreeQueries';
import type { ApiPromise } from '@polkadot/api';

/** Leaves read per `accountLeaves.multi` call. */
export const LEAF_SCAN_CHUNK = 256n;
/** Most leaves one lookup reads by default. */
export const LEAF_SCAN_MAX = 65_536n;

export interface FindAccountLeavesParams {
  polkadotApi: ApiPromise;
  /** 0x + 64 lowercase hex digits each. */
  commitments: readonly string[];
  /** Lowest leaf index to look at (inclusive). */
  fromLeafIndex: bigint;
  /** Block hash to read at (the finalized head). */
  at: string;
  /** Most leaves to read. Default `LEAF_SCAN_MAX`. */
  maxLeaves?: bigint;
}

export interface FindAccountLeavesResult {
  /** commitment → leaf index, for the ones found. */
  found: Map<string, bigint>;
  /** False when the scan stopped at `maxLeaves` before reaching `fromLeafIndex`. */
  complete: boolean;
  /**
   * Every leaf from this index up to the tip was read. A commitment not found is not a leaf in
   * that range, so it is absent for good only if its own lowest possible index is at or above
   * this (see `leafSearchedFor`). The tree only grows, so a repeat can't reach further down.
   */
  readFrom: bigint;
}

/** Whether `commitment`, whose leaf can't be below `lowest`, was found or ruled out. */
export function leafSearchedFor(
  result: FindAccountLeavesResult,
  commitment: string,
  lowest: bigint,
): boolean {
  return result.found.has(commitment) || result.readFrom <= lowest;
}

/**
 * Looks for each commitment among `accountLeaves[fromLeafIndex .. nextAccountLeafIndex)` at
 * block `at`, from the tip down, and stops once every commitment is found, `fromLeafIndex` is
 * reached, or `maxLeaves` leaves have been read. A commitment found twice (honest states can't
 * repeat one) keeps its highest index.
 *
 * @throws the RPC error when the node can't be read
 */
export async function findAccountLeaves(
  params: FindAccountLeavesParams,
): Promise<FindAccountLeavesResult> {
  const {
    polkadotApi,
    commitments,
    fromLeafIndex,
    at,
    maxLeaves = LEAF_SCAN_MAX,
  } = params;
  const found = new Map<string, bigint>();
  if (commitments.length === 0) {
    return { found, complete: true, readFrom: fromLeafIndex };
  }

  const wanted = new Set(commitments);
  const apiAt = await polkadotApi.at(at);
  const next = (
    await apiAt.query.confidentialAssets.nextAccountLeafIndex()
  ).toBigInt();

  let hi = next;
  let budget = maxLeaves;
  while (hi > fromLeafIndex && found.size < wanted.size) {
    if (budget <= 0n) return { found, complete: false, readFrom: hi };
    const aligned = ((hi - 1n) / LEAF_SCAN_CHUNK) * LEAF_SCAN_CHUNK;
    let lo = aligned > fromLeafIndex ? aligned : fromLeafIndex;
    if (hi - lo > budget) lo = hi - budget;

    const indices = leafIndexRange(lo, hi);
    const leaves =
      await apiAt.query.confidentialAssets.accountLeaves.multi(indices);
    // From the top, so a repeated commitment keeps its highest index.
    for (let i = leaves.length - 1; i >= 0; i--) {
      const leaf = leaves[i];
      if (!leaf.isSome) continue;
      const hex = leaf.unwrap().toHex();
      if (wanted.has(hex) && !found.has(hex)) found.set(hex, indices[i]);
    }
    budget -= hi - lo;
    hi = lo;
  }
  return { found, complete: true, readFrom: hi };
}
