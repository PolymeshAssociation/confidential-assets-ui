/**
 * Dev-chain connection for chain tests (`pnpm test:chain`).
 *
 * Reads CHAIN_TEST_NODE_URL (default ws://localhost:9944). Vitest loads `.env`, whose
 * VITE_POLYMESH_NODE_URL is the public testnet: never use it here.
 */

import { ApiPromise, WsProvider } from '@polkadot/api';

export const CHAIN_TEST_NODE_URL =
  process.env.CHAIN_TEST_NODE_URL ?? 'ws://localhost:9944';

/** Connects to the dev chain. Call `api.disconnect()` in `afterAll`. */
export async function connectDevChain(
  url: string = CHAIN_TEST_NODE_URL,
): Promise<ApiPromise> {
  return ApiPromise.create({ provider: new WsProvider(url), noInitWarn: true });
}
