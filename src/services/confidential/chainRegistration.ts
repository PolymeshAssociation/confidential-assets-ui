/**
 * An account's registration for an asset, and its account leaves, read from the chain alone.
 *
 * Activity starts from the registration state. It is re-derived from the keys
 * (`historyStart`, the DID the chain links to the account, counter 0 as this app registers), and
 * its commitment is looked up among the chain's account leaves (`findAccountLeaves`). No indexer
 * is asked, so the account's public key is never sent to one. The node is asked for
 * `accountAssetRegistrations(account, asset)` and `accountDid(account)`, which the app already
 * reads elsewhere, and for ranges of account leaves.
 *
 * A leaf index saved on this device (`knownLeafIndex`, from `registrationLeafStorage`) is tried
 * first, with one read: it is used only if the chain's leaf there is the derived commitment.
 * Otherwise the leaves are searched, up to `maxLeaves` from the tip down.
 */

import type { ApiPromise } from '@polkadot/api';
import type { ChainLeavesReader, HistoryRegistration } from './accountHistory';
import { findAccountLeaves } from './accountLeafLookup';
import { apiAtOrLatest } from './chainBlock';
import { readAccountDid, readIsRegisteredForAsset } from './chainReads';
import type { DartApi } from './dartApi';
import type { FinalizedBlock } from './finalizedBlock';
import { readFinalizedBlock } from './finalizedBlock';

export type ChainRegistration =
  | { kind: 'found'; registration: HistoryRegistration }
  /** The chain has no registration of this account for the asset, or no DID for it. */
  | { kind: 'not-registered' }
  /**
   * Registered, but its derived commitment is not among the leaves read: registered with another
   * identity or counter (`complete`), or further back than the lookup reads (`!complete`).
   */
  | { kind: 'not-found'; complete: boolean };

export async function findChainRegistration({
  polkadotApi,
  dart,
  assetId,
  accountPublicKey,
  counter = 0,
  maxLeaves,
  knownLeafIndex,
  finalized: atBlock,
}: {
  polkadotApi: ApiPromise;
  dart: Pick<DartApi, 'historyStart'>;
  assetId: number;
  accountPublicKey: string;
  counter?: number;
  /** Most leaves to read; `findAccountLeaves`'s default when left out. */
  maxLeaves?: bigint;
  /** A leaf index saved earlier for this registration: checked against the chain, not trusted. */
  knownLeafIndex?: bigint | null;
  /** The finalized block to read at; read here when left out. */
  finalized?: FinalizedBlock;
}): Promise<ChainRegistration> {
  const finalized = atBlock ?? (await readFinalizedBlock(polkadotApi));
  const at = await polkadotApi.at(finalized.hash);
  const [registered, did] = await Promise.all([
    readIsRegisteredForAsset(at, accountPublicKey, assetId),
    readAccountDid(at, accountPublicKey),
  ]);
  if (!registered || did === null) return { kind: 'not-registered' };

  const start = await dart.historyStart({
    assetId,
    did,
    counter,
    lookahead: 1,
  });
  const commitment = start.commitment.toLowerCase();
  const found = (leaf: bigint): ChainRegistration => ({
    kind: 'found',
    registration: {
      did,
      counter,
      commitment,
      leafIndex: leaf.toString(),
      // Found at the finalized head: final, but the chain doesn't say in which block.
      block: null,
      atMs: null,
    },
  });
  if (knownLeafIndex !== undefined && knownLeafIndex !== null) {
    const saved =
      await at.query.confidentialAssets.accountLeaves(knownLeafIndex);
    if (saved.isSome && saved.unwrap().toHex().toLowerCase() === commitment) {
      return found(knownLeafIndex);
    }
  }
  const scan = await findAccountLeaves({
    polkadotApi,
    commitments: [commitment],
    fromLeafIndex: 0n,
    at: finalized.hash,
    maxLeaves,
  });
  const leaf = scan.found.get(commitment);
  if (leaf === undefined) return { kind: 'not-found', complete: scan.complete };
  return found(leaf);
}

/**
 * Reads `confidentialAssets.accountLeaves` in one multi-query: at block `at` when given (recovery
 * reads everything at one finalized block), else at the latest block (Activity).
 */
export function chainLeavesReader(
  polkadotApi: ApiPromise,
  at?: string,
): ChainLeavesReader {
  return async (indices) => {
    if (indices.length === 0) return [];
    const api = await apiAtOrLatest(polkadotApi, at);
    const leaves =
      await api.query.confidentialAssets.accountLeaves.multi(indices);
    return leaves.map((leaf) =>
      leaf.isSome ? leaf.unwrap().toHex().toLowerCase() : null,
    );
  };
}
