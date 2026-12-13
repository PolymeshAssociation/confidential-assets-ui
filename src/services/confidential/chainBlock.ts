/**
 * Which block a chain read is made at. The finalized head is `readFinalizedBlock`
 * (`finalizedBlock.ts`); each read site keeps its own choice of best or finalized.
 */

import type { ApiPromise } from '@polkadot/api';
import type { ApiDecoration } from '@polkadot/api/types';

/** The API at one block, or the latest one. */
export type ChainQuery = ApiPromise | ApiDecoration<'promise'>;

/**
 * The API at the best head, so that several reads see one block (`chain.getHeader`, then
 * `api.at` its hash). `hash` and `number` are read from the header when asked for.
 */
export async function apiAtBest(api: ApiPromise): Promise<{
  at: ApiDecoration<'promise'>;
  readonly hash: string;
  readonly number: number;
}> {
  const header = await api.rpc.chain.getHeader();
  const at = await api.at(header.hash);
  return {
    at,
    get hash() {
      return header.hash.toHex();
    },
    get number() {
      return header.number.toNumber();
    },
  };
}

/** The API at block `at` when given, else the API itself (the latest block). */
export async function apiAtOrLatest(
  api: ApiPromise,
  at?: string,
): Promise<ChainQuery> {
  return at ? api.at(at) : api;
}
