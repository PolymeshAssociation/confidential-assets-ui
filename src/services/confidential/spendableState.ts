/**
 * The steps every flow that spends an account state shares: mint (`mintAsset.ts`), the leg
 * proofs (`settlement/settlementHelpers.ts`), and, per party, the instant settlement and the
 * draft answer (`settlement/instantPartySlots.ts`).
 *
 * The order of the checks is each flow's own and stays with it: the state lock first, then
 * `openSpendableState` (synchronous, before any `await`), then `assertStateCurrent`, then
 * `requireLeafIndex` (the instant flows check the leaf index before `assertStateCurrent`).
 */

import type { AccountAssetStateRecord } from '@/types/asset';
import { readAccountLeafPathInputs } from '@/utils/curveTreeQueries';
import type { ApiPromise } from '@polkadot/api';
import type { AccountAssetState } from '@polymesh/dart-wasm';
import type { DartApi } from './dartApi';
import { afterBestBlockFinalized } from './finalizedBlock';
import { assertSpendable, restoreAccountAssetState } from './helpers';
import { stateAfterProof } from './stateAfterProof';

export const NO_LEAF_INDEX_MESSAGE =
  'This account state has no leaf index yet: its asset registration is not confirmed.';

/**
 * Restores the record's state and refuses one that can't be spent (`assertSpendable`).
 * Synchronous. Frees the state if it throws; otherwise the caller frees it.
 * @throws StateStaleError, StateNotSpendableError
 */
export function openSpendableState(
  record: AccountAssetStateRecord,
): AccountAssetState {
  const state = restoreAccountAssetState(record.stateBytes);
  try {
    assertSpendable(record, state);
  } catch (e) {
    state.free();
    throw e;
  }
  return state;
}

/** @throws Error (`NO_LEAF_INDEX_MESSAGE`) when the state has no leaf index yet */
export function requireLeafIndex(
  state: Pick<AccountAssetState, 'leafIndex'>,
): bigint {
  const leafIndex = state.leafIndex();
  if (leafIndex === undefined) throw new Error(NO_LEAF_INDEX_MESSAGE);
  return leafIndex;
}

/**
 * Reads the account leaf path's data on the page, builds the path in the worker, then the proof
 * (`build`), and checks the state the worker returned (`stateAfterProof`).
 *
 * @returns the state with its pending update (`state` is then freed), and what `build` returned
 * @throws whatever `build` throws, or a state mismatch: `state` is left as it was (the caller
 *   frees it)
 */
export async function buildStateProof<
  B extends { stateBytes: Uint8Array },
>(args: {
  dart: Pick<DartApi, 'accountLeafPath'>;
  polkadotApi: ApiPromise;
  state: AccountAssetState;
  leafIndex: bigint;
  build: (inputs: {
    stateBytes: Uint8Array;
    pathBytes: Uint8Array;
  }) => Promise<B>;
}): Promise<{ state: AccountAssetState; built: B }> {
  const { dart, polkadotApi, state, leafIndex, build } = args;
  // Read on the page, built in the worker (the first build in a wasm instance is slow).
  const { pathBytes } = await dart.accountLeafPath(
    await readAccountLeafPathInputs({
      currentLeafIndex: leafIndex,
      polkadotApi,
    }),
  );
  const built = await build({ stateBytes: state.toBytes(), pathBytes });
  return { state: stateAfterProof(state, built.stateBytes), built };
}

/** True for the chain's refusal of a proof whose state was already spent. */
export function isNullifierUsedRefusal(refusal: {
  section: string;
  name: string;
}): boolean {
  return (
    refusal.section === 'confidentialAssets' &&
    refusal.name === 'NullifierAlreadyUsed'
  );
}

/**
 * After a refusal: when the chain says the state was already spent, persists the last record
 * written flagged `stale`, so no second proof (and fee) is built on it until the state check
 * has run. A `pendingUnknown` record is left as it is.
 *
 * @returns whether the record was flagged
 */
export function flagStaleAfterRefusal(args: {
  refusal: { section: string; name: string };
  last: AccountAssetStateRecord | undefined;
  persistState: (record: AccountAssetStateRecord) => void;
}): boolean {
  const { refusal, last, persistState } = args;
  if (!isNullifierUsedRefusal(refusal) || !last || last.pendingUnknown) {
    return false;
  }
  persistState({ ...last, stale: true });
  return true;
}

/**
 * After a refusal: when the chain says the state was already spent (`isNullifierUsedRefusal`),
 * starts `check` once the block that spent it is finalized (`afterBestBlockFinalized`). The state
 * check reads the finalized chain, and would clear a `stale` flag before that. Does not wait for
 * the check.
 *
 * @returns whether the check was started
 */
export function resyncAfterNullifierUsed(
  polkadotApi: ApiPromise,
  refusal: { section: string; name: string } | undefined,
  check: () => Promise<void>,
): boolean {
  if (!refusal || !isNullifierUsedRefusal(refusal)) return false;
  void afterBestBlockFinalized(polkadotApi, check);
  return true;
}

/**
 * Runs `fn` with the state of `stateBytes`, then frees it. `fn` is synchronous: the state is
 * freed when it returns.
 */
export function withRestoredState<T>(
  stateBytes: string,
  fn: (state: AccountAssetState) => T,
  restoreState: (
    stateBytes: string,
  ) => AccountAssetState = restoreAccountAssetState,
): T {
  const state = restoreState(stateBytes);
  try {
    return fn(state);
  } finally {
    state.free();
  }
}
