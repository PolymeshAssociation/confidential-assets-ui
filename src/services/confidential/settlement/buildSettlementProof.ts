/**
 * The settlement proof (`SettlementBuilder`), shared by `createSettlement` and the instant
 * settlement. Built in the worker (`dartHandler.ts`): it needs no keys, but takes seconds. Every
 * asset's path is read at one block, so that they all end at the root the builder takes.
 */

import {
  getAssetCurveTreeState,
  readAssetLeafPathInputs,
} from '@/utils/curveTreeQueries';
import type { ApiPromise } from '@polkadot/api';
import type { DartKeylessApi } from '../dartApi';
import type { ISettlementLeg } from './createSettlement';

export interface BuiltSettlementProof {
  proofHex: string;
  /** Settlement reference (0x hex of its 32 bytes), fixed by the proof. */
  settlementRef: string;
  /** The memo as text (`memoText()`), `undefined` if it isn't valid UTF-8. */
  memoText?: string;
  legCount: number;
  /** The asset tree root block the proof was built against. */
  rootBlock: number;
  /** Each leg's `SettlementLegEncrypted.toBytes()`, by leg index. */
  legs: Uint8Array[];
}

/**
 * Builds the proof of a settlement of `legs`.
 * @throws Error if there is no leg; DartWasmError from the builder (`InvalidInput`, `ProofFailed`)
 */
export async function buildSettlementProof(params: {
  legs: ISettlementLeg[];
  /** Optional memo, stored as its UTF-8 bytes. */
  memo?: string;
  /** Only for an `executeInstantSettlement` bundle: the account that signs it. */
  submitter?: string;
  polkadotApi: ApiPromise;
  dart: DartKeylessApi;
}): Promise<BuiltSettlementProof> {
  const { legs, memo = '', submitter, polkadotApi, dart } = params;
  if (legs.length === 0) {
    throw new Error('At least one leg is required');
  }

  // One root for every asset: the asset tree's last update.
  const { root, blockHash, blockNumber } =
    await getAssetCurveTreeState(polkadotApi);

  // Fetch each asset's path at that block, once per asset.
  const assetPaths: { assetId: number; pathBytes: Uint8Array }[] = [];
  for (const leg of legs) {
    const assetId = leg.assetState.assetId();
    if (assetPaths.some((p) => p.assetId === assetId)) continue;
    // Read on the page, built in the worker (the first build in a wasm instance is slow).
    const { pathBytes } = await dart.assetLeafPath(
      await readAssetLeafPathInputs({
        currentLeafIndex: leg.assetState.leafIndex(),
        polkadotApi,
        blockHash,
        blockNumber,
      }),
    );
    assetPaths.push({ assetId, pathBytes });
  }

  return dart.settlementProof({
    memo,
    ...(submitter !== undefined ? { submitter } : {}),
    rootBlock: blockNumber,
    root,
    assetPaths,
    legs: legs.map((leg) => ({
      sender: leg.senderPublicKeys.toBytes(),
      receiver: leg.receiverPublicKeys.toBytes(),
      assetState: leg.assetState.toBytes(),
      amount: leg.amount,
    })),
  });
}
