/**
 * The finalized head: the one block every state check reads at (`chain.getFinalizedHead`,
 * its header, and `timestamp.now` at it).
 */

import type { ApiPromise } from '@polkadot/api';

export interface FinalizedBlock {
  hash: string;
  number: number;
  /** `timestamp.now` at that block, in ms. */
  now: bigint;
}

/** `chain.getFinalizedHead`, its header, and `timestamp.now` at it. */
export async function readFinalizedBlock(
  polkadotApi: ApiPromise,
): Promise<FinalizedBlock> {
  const head = await polkadotApi.rpc.chain.getFinalizedHead();
  const hash = head.toHex();
  const [header, apiAt] = await Promise.all([
    polkadotApi.rpc.chain.getHeader(hash),
    polkadotApi.at(hash),
  ]);
  const now = (await apiAt.query.timestamp.now()).toBigInt();
  return { hash, number: header.number.toNumber(), now };
}

/** How long the state check after a `NullifierAlreadyUsed` refusal waits for finality. */
export const RESYNC_FINALITY_TIMEOUT_MS = 60_000;

/**
 * Resolves with the finalized block number once the finalized head is at or past
 * `blockNumber` (`chain.subscribeFinalizedHeads`).
 * @throws Error when it is not finalized within `timeoutMs`; the subscription is closed
 */
export function waitForFinalizedBlock(
  polkadotApi: ApiPromise,
  blockNumber: number,
  timeoutMs = 120_000,
): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    let unsub: (() => void) | undefined;
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      unsub?.();
      fn();
    };
    const timer = setTimeout(
      () =>
        finish(() =>
          reject(new Error(`Block #${blockNumber} not finalized in time`)),
        ),
      timeoutMs,
    );
    polkadotApi.rpc.chain
      .subscribeFinalizedHeads((header) => {
        const number = header.number.toNumber();
        if (number >= blockNumber) finish(() => resolve(number));
      })
      .then((u) => {
        unsub = u;
        if (done) u();
      })
      .catch((err: unknown) => finish(() => reject(err)));
  });
}

/**
 * Runs `check` once the chain's best block at the call is finalized, waiting at most
 * `RESYNC_FINALITY_TIMEOUT_MS`. A failed read of the best block, or the timeout, runs it anyway.
 */
export async function afterBestBlockFinalized(
  polkadotApi: ApiPromise,
  check: () => Promise<void>,
): Promise<void> {
  try {
    const best = (await polkadotApi.rpc.chain.getHeader()).number.toNumber();
    await waitForFinalizedBlock(polkadotApi, best, RESYNC_FINALITY_TIMEOUT_MS);
  } catch {
    // Check anyway.
  }
  await check();
}
