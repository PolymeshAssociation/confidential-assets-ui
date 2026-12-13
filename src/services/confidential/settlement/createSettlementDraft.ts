/**
 * Create a settlement draft: the coordinator's part of an instant settlement whose parties'
 * keys are in other browsers
 *
 * Library call: `SettlementBuilder.build(submitter)` (`buildSettlementProof`), in the worker,
 * keyless. The proof is bound to the submitter: every party's proof is then built for the same
 * account, and `confidentialAssets.executeInstantSettlement` verifies them all "with a context
 * derived from the signing account" (the pallet's doc). Another signer is refused
 * (`InvalidProof`).
 *
 * The draft holds the settlement proof (its encrypted legs and its memo), the submitter's
 * address, the chain and the reference: what `executeInstantSettlement` will publish, and nothing
 * more. No amount, asset or party key is written to it; each party reads its own legs with its
 * key (`readDraftRoles`).
 *
 * The proof names an asset tree root (`rootBlock`), accepted while younger than
 * `maxAssetCurveTreeRootAge` (24 h on the dev chain, `api.consts.confidentialAssets`): the draft
 * must be submitted before then. The app shows that time and checks it before submitting; the
 * rule is inferred from the storage doc and is not reachable on the dev chain.
 *
 * Nothing is submitted and no account state is touched.
 */

import type { ApiPromise } from '@polkadot/api';
import type { DartKeylessApi } from '../dartApi';
import { buildSettlementProof } from './buildSettlementProof';
import { rootExpiresAt } from './draftChain';
import type { SettlementDraftV1 } from './draftFormat';
import { DRAFT_TYPE } from './draftFormat';
import type { InstantSettlementLeg } from './executeInstantSettlement';
import { planInstantSettlement } from './instantSettlementPlan';
import { InstantSettlementUnavailableError } from './instantSettlementUnavailable';

export interface CreateSettlementDraftParams {
  /** As for `executeInstantSettlement`: each leg with its asset's current `mediatorAccountKeys`. */
  legs: InstantSettlementLeg[];
  memo?: string;
  /** SS58 address of the account that will sign. */
  submitter: string;
  genesisHash: string;
  polkadotApi: ApiPromise;
  dart: DartKeylessApi;
  /** The chain's `maxSettlementLegs`, when known. */
  maxLegs?: number;
}

export interface CreatedSettlementDraft {
  draft: SettlementDraftV1;
  /** Per leg, how many mediator proofs the bundle needs (the asset's mediator count now). */
  mediatorCounts: number[];
  /** Chain time (ms, decimal) after which the settlement proof's root is too old; null if unread. */
  expiresAtMs: string | null;
}

/** Thrown when the legs are more than the chain takes in one settlement. */
export class TooManyLegsError extends Error {
  constructor(max: number) {
    super(`A settlement takes at most ${max} legs.`);
    this.name = 'TooManyLegsError';
  }
}

/**
 * Builds the settlement proof for `submitter` and returns the draft to share.
 * @throws InstantSettlementUnavailableError (`noLegs`, `noSigner`, `stateUsedTwice`)
 * @throws TooManyLegsError
 * @throws DartWasmError from the builder
 */
export async function createSettlementDraft(
  params: CreateSettlementDraftParams,
): Promise<CreatedSettlementDraft> {
  const { legs, memo, submitter, genesisHash, polkadotApi, dart, maxLegs } =
    params;
  if (legs.length === 0) throw new InstantSettlementUnavailableError('noLegs');
  if (!submitter) throw new InstantSettlementUnavailableError('noSigner');

  // E4 and the leg limit. Every key is taken as local and no state is read: each party checks
  // its own when it answers.
  const planLegs = legs.map((leg) => ({
    assetId: String(leg.assetState.assetId()),
    amount: BigInt(leg.amount),
    senderAccountKey: leg.senderPublicKeys.toJs().accountPublicKey,
    receiverAccountKey: leg.receiverPublicKeys.toJs().accountPublicKey,
    mediatorAccountKeys: leg.mediatorAccountKeys,
  }));
  const allKeys = new Set<string>();
  for (const l of planLegs) {
    allKeys.add(l.senderAccountKey);
    allKeys.add(l.receiverAccountKey);
    for (const m of l.mediatorAccountKeys) allKeys.add(m);
  }
  const planned = planInstantSettlement({
    legs: planLegs,
    localKeys: [...allKeys].map((k) => ({ name: k, accountPublicKey: k })),
    signerAddress: submitter,
    ...(maxLegs !== undefined ? { maxLegs } : {}),
  });
  if (!planned.ok) {
    const twice = planned.blockers.find((b) => b.reason === 'stateUsedTwice');
    if (twice && twice.reason === 'stateUsedTwice') {
      throw new InstantSettlementUnavailableError('stateUsedTwice', {
        legId: twice.legIds[1],
        accountPublicKey: twice.accountPublicKey,
      });
    }
    if (planned.blockers.some((b) => b.reason === 'tooManyLegs')) {
      throw new TooManyLegsError(maxLegs ?? legs.length);
    }
    throw new InstantSettlementUnavailableError('noLegs');
  }

  const proof = await buildSettlementProof({
    legs,
    memo,
    submitter,
    polkadotApi,
    dart,
  });

  let expiresAtMs: string | null = null;
  try {
    const expires = await rootExpiresAt({
      polkadotApi,
      tree: 'asset',
      rootBlock: proof.rootBlock,
    });
    expiresAtMs = expires?.toString() ?? null;
  } catch (err) {
    console.warn('[createSettlementDraft] Could not read the root age:', err);
  }

  return {
    draft: {
      type: DRAFT_TYPE,
      version: 1,
      genesisHash,
      submitter,
      settlementRef: proof.settlementRef,
      settlementProof: proof.proofHex,
      legCount: proof.legCount,
      rootBlock: proof.rootBlock,
      createdAt: Date.now(),
    },
    mediatorCounts: legs.map((l) => l.mediatorAccountKeys.length),
    expiresAtMs,
  };
}
