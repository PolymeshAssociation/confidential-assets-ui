/**
 * The local SubQuery indexer, for chain tests that check the indexer-backed features.
 *
 * Reads CHAIN_TEST_INDEXER_URL (default http://localhost:3001/graphql). Never VITE_SUBQUERY_URL:
 * Vitest loads `.env`, whose value is the public testnet's endpoint.
 */

import type { IndexerClient } from '@/services/indexer';
import {
  createIndexerClient,
  decideIndexerSupport,
  readIndexerInfo,
} from '@/services/indexer';
import type { ApiPromise } from '@polkadot/api';
import { connectDevChain } from './api';

export const CHAIN_TEST_INDEXER_URL =
  process.env.CHAIN_TEST_INDEXER_URL ?? 'http://localhost:3001/graphql';

/**
 * A client for the test indexer, or `null` (with the reason logged) when it can't be reached,
 * is not supported, or indexes another chain than `api`'s.
 */
export async function indexerForChain(
  api: ApiPromise,
  url: string = CHAIN_TEST_INDEXER_URL,
): Promise<IndexerClient | null> {
  const client = createIndexerClient({ url });
  try {
    const info = await readIndexerInfo(client);
    const support = decideIndexerSupport(info, api.genesisHash.toHex());
    if (!support.supported) {
      console.warn(
        `Skipping indexer tests: ${url} is ${support.reason} (${support.version ?? 'no version'}).`,
      );
      return null;
    }
    return client;
  } catch (e) {
    console.warn(
      `Skipping indexer tests: ${url} did not answer (${e instanceof Error ? e.message : String(e)}).`,
    );
    return null;
  }
}

/**
 * A client for the test indexer, checked against the dev chain over a connection of its own, or
 * `null` (see `indexerForChain`). For a chain test file's top level, to skip its indexer tests.
 */
export async function probeIndexer(): Promise<IndexerClient | null> {
  const probe = await connectDevChain();
  try {
    return await indexerForChain(probe);
  } finally {
    await probe.disconnect();
  }
}

/** Polls the indexer once a second until it has processed `blockNumber`. */
async function waitForIndexer(
  client: IndexerClient,
  blockNumber: number,
  timeoutMs = 60_000,
): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const info = await readIndexerInfo(client);
    if (info.lastProcessedHeight >= blockNumber)
      return info.lastProcessedHeight;
    if (Date.now() > deadline) {
      throw new Error(
        `The indexer is at block ${info.lastProcessedHeight}, not ${blockNumber}, after ${timeoutMs} ms`,
      );
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** Waits until the indexer has processed the chain's current best block. */
export async function waitForIndexerAtHead(
  client: IndexerClient,
  api: ApiPromise,
  timeoutMs = 60_000,
): Promise<number> {
  const header = await api.rpc.chain.getHeader();
  return waitForIndexer(client, header.number.toNumber(), timeoutMs);
}
