/**
 * Confirms matched open legs against the chain: one batched read at one block.
 *
 * For each leg: `confidentialAssets.settlementLegs(ref, legId)` (are the chain's bytes the
 * ones scanned?), `settlementState(ref)` and, for a mediator, `legAffirmationStatus(ref,
 * legId, Mediator(index))`. Each leg is asked for by its ID, so the node's operator can see
 * which legs were asked for (the console says so).
 *
 * A leg the chain no longer holds is finalized: it is not shown as open. An absent mediator
 * status reads as `Pending`, as the details page reads it.
 */

import type { ApiPromise } from '@polkadot/api';
import { u8aEq } from '@polkadot/util';

export interface ConfirmLeg {
  settlementId: string;
  legId: number;
  /** The bytes scanned; compared with the chain's. */
  bytes?: Uint8Array;
  /** The key's mediator index in the leg, for its affirmation status. */
  mediatorIndex?: number;
}

export interface LegConfirmation {
  /** The chain still holds the leg. */
  onChain: boolean;
  /** The chain's bytes equal the scanned ones (false when either is missing). */
  bytesEqual: boolean;
  /** The chain's SCALE bytes, when it holds the leg. */
  chainBytes?: Uint8Array;
  /** `settlementState(ref)`; absent when the chain has none. */
  settlementStatus?: string;
  /** The key's mediator status; only for a leg given a `mediatorIndex`. */
  mediatorStatus?: string;
}

/** Reads every leg's chain state at `at` (the finalized head when not given). */
export async function confirmOpenLegs(
  polkadotApi: ApiPromise,
  legs: readonly ConfirmLeg[],
  at?: string,
): Promise<{ at: string; confirmations: LegConfirmation[] }> {
  const hash = at ?? (await polkadotApi.rpc.chain.getFinalizedHead()).toHex();
  if (legs.length === 0) return { at: hash, confirmations: [] };
  const apiAt = await polkadotApi.at(hash);
  const q = apiAt.query.confidentialAssets;
  const mediated = legs.flatMap((l, i) =>
    l.mediatorIndex !== undefined ? [i] : [],
  );
  const [legValues, states, statuses] = await Promise.all([
    q.settlementLegs.multi(legs.map((l) => [l.settlementId, l.legId])),
    q.settlementState.multi(legs.map((l) => l.settlementId)),
    mediated.length > 0
      ? q.legAffirmationStatus.multi(
          mediated.map((i) => [
            legs[i].settlementId,
            legs[i].legId,
            { Mediator: legs[i].mediatorIndex },
          ]),
        )
      : Promise.resolve([]),
  ]);
  const mediatorStatus = new Map<number, string>();
  mediated.forEach((i, j) => {
    const s = statuses[j];
    mediatorStatus.set(i, s.isSome ? s.unwrap().type : 'Pending');
  });
  const confirmations = legs.map((l, i): LegConfirmation => {
    const value = legValues[i];
    let chainBytes: Uint8Array | undefined;
    try {
      chainBytes = value.isSome ? value.unwrap().toU8a() : undefined;
    } catch {
      chainBytes = undefined;
    }
    const state = states[i];
    return {
      onChain: chainBytes !== undefined,
      bytesEqual:
        chainBytes !== undefined &&
        l.bytes !== undefined &&
        u8aEq(chainBytes, l.bytes),
      ...(chainBytes ? { chainBytes } : {}),
      ...(state.isSome ? { settlementStatus: state.unwrap().type } : {}),
      ...(mediatorStatus.has(i)
        ? { mediatorStatus: mediatorStatus.get(i) }
        : {}),
    };
  });
  return { at: hash, confirmations };
}
