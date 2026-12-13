/**
 * Vitest global setup for the chain tests (`vitest.chain.config.ts`): runs once per run,
 * before any file starts. Connects once, sends back to Alice the POLYX of pools that earlier
 * runs left behind when they were killed (`poolLedger.ts`), makes this run's pool of signers
 * and identities (one slot per worker, see `pool.ts`) and provides it to the files as
 * `chainTestPool`. Its teardown, once every file has finished, sends the pool's remaining
 * POLYX back to Alice.
 */

import type { TestProject } from 'vitest/node';
import { CHAIN_TEST_NODE_URL, connectDevChain } from './api';
import type { ChainTestPool } from './pool';
import {
  chainTestSlotCount,
  createPool,
  newRunId,
  returnPoolFunds,
} from './pool';
import { forgetPool, recordPool, sweepStrandedPools } from './poolLedger';

const polyx = (planck: bigint) => (Number(planck) / 1e6).toFixed(1);

export default async function setup(
  project: TestProject,
): Promise<() => Promise<void>> {
  let pool: ChainTestPool;
  const api = await connectDevChain();
  try {
    const stranded = await sweepStrandedPools(api, CHAIN_TEST_NODE_URL);
    if (stranded.pools > 0) {
      console.info(
        `[chain tests] returned ${polyx(stranded.returned)} POLYX to Alice from ${stranded.pools} pool(s) of killed runs`,
      );
    }

    const started = Date.now();
    const slotCount = chainTestSlotCount();
    const runId = newRunId();
    // Recorded before it is funded: if this run is killed, the next one returns its POLYX.
    recordPool({
      runId,
      slotCount,
      nodeUrl: CHAIN_TEST_NODE_URL,
      pid: process.pid,
    });
    pool = await createPool(api, slotCount, runId);
    console.info(
      // Not the run's seed (`runId`): with the public dev phrase it gives the pool's keys.
      `[chain tests] pool: ${pool.slots.length} slots ready in ${((Date.now() - started) / 1000).toFixed(1)} s`,
    );
    project.provide('chainTestPool', pool);
  } finally {
    await api.disconnect();
  }

  return async () => {
    const teardownApi = await connectDevChain();
    try {
      const { spent, maxSpent, failed } = await returnPoolFunds(
        teardownApi,
        pool,
      );
      if (failed === 0) forgetPool(pool.runId);
      console.info(
        `[chain tests] pool funds returned to Alice${failed ? ` (${failed} sends failed: the next run retries them)` : ''}; the run spent ${polyx(spent)} POLYX in fees, at most ${polyx(maxSpent)} by one member`,
      );
    } finally {
      await teardownApi.disconnect();
    }
  };
}
