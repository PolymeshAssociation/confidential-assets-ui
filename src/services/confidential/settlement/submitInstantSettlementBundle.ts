/**
 * Submit an instant settlement bundle of proofs collected from other people
 *
 * Library calls (in the worker, keyless): `InstantSettlementProofBuilder` over the draft's
 * `SettlementProof` and each party's `InstantSenderAffirmationProof`,
 * `InstantReceiverAffirmationProof` and `MediatorAffirmationProof`, added in any order; or
 * `InstantSettlementProof.fromHex` for a bundle file. Extrinsic:
 * `confidentialAssets.executeInstantSettlement(proof)`.
 *
 * Every proof was built for one account, the submitter: "All proofs in the instant settlement
 * are verified with a context derived from the signing account, so another account cannot
 * extract and submit a subset of the batch" (the pallet's doc). So the submit refuses any other
 * signer (`expectedSigner`). The submitter needs no key of the transfer.
 *
 * This browser cannot verify a proof before sending: the library's browser build has no
 * verifier, and a proof doesn't record its submitter. A wrong proof, or one built for another
 * submitter, makes the chain refuse the whole transaction (`InvalidProof`), and the fee is paid.
 * What can be read beforehand is checked at the finalized head to save a fee: the reference not
 * on chain, the settlement proof's asset root younger than `maxAssetCurveTreeRootAge`, each
 * party proof's account root younger than `maxAccountCurveTreeRootAge`, and each party proof's
 * nullifier unspent. A read failure skips them (the chain is the final check).
 *
 * A party's state handed over for this bundle (`buildDraftProofs`) ends in one of three ways
 * only: the chain shows it landed, its proof expired, or the user withdrew it. Here nothing is
 * written before or at signing. On success each local party (a key of this browser that
 * answered) is committed from its own `AccountStateUpdated` event; on a refusal, a wallet cancel
 * or an unknown outcome the records stay handed over: the same proofs can go into another
 * bundle, and the state check settles them.
 */

import {
  getAccountAssetState,
  listAccountAssetStates,
  saveAccountAssetState,
} from '@/services/storage/assetStorage';
import type { StateUpdateKind } from '@/services/transaction/events';
import {
  findInstantAffirmationUpdates,
  instantUpdateOf,
  readAccountStateUpdates,
} from '@/services/transaction/events';
import {
  TransactionError,
  TransactionOutcomeUnknownError,
  extrinsicFailure,
  outcomeFromError,
  refusedDispatchError,
} from '@/services/transaction/outcome';
import type {
  SubmitTransaction,
  TransactionResult,
} from '@/services/transaction/types';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { PartyRole } from '@/types/roles';
import { errorText, isDartError } from '@/utils/error';
import { hexByteLength } from '@/utils/hex';
import type { ApiPromise } from '@polkadot/api';
import type { AccountAssetState } from '@polymesh/dart-wasm';
import { readSettlementStatus } from '../chainReads';
import type { ChainRecord } from '../chainRecord';
import {
  envelopeOf,
  matchUpdateEvent,
  recordOf,
  settlementDetailsOf,
  stateUpdate,
} from '../chainRecord';
import type { DartKeylessApi } from '../dartApi';
import { readFinalizedBlock } from '../finalizedBlock';
import { restoreAccountAssetState, settleRecord } from '../helpers';
import { queryNullifiersSpent } from '../nullifierSpent';
import { withRestoredState } from '../spendableState';
import { withStateLocks } from '../stateLock';
import { SettlementOutcomeUnknownError } from './createSettlement';
import { rootExpiresAt } from './draftChain';
import type {
  DraftProofEntry,
  SettlementBundleV1,
  SettlementDraftV1,
} from './draftFormat';
import { BUNDLE_TYPE } from './draftFormat';
import { InstantSettlementRefusedError } from './executeInstantSettlement';

// ============================================================================
// Types
// ============================================================================

export type SubmitBundleStep = 'checking' | 'bundling' | 'submitting';

export interface SubmitBundleParams {
  /** `SettlementProof.toHex()` and the collected proofs, or a ready bundle. */
  source:
    | { settlementProofHex: string; proofs: DraftProofEntry[] }
    | { bundleHex: string };
  settlementRef: string;
  /** The account the proofs were built for. The submitter refuses any other signer. */
  submitter: string;
  polkadotApi: ApiPromise;
  dart: Pick<
    DartKeylessApi,
    | 'instantSettlementProof'
    | 'readInstantProof'
    | 'readInstantSettlementProof'
    | 'readSettlementProof'
  >;
  submitTransaction: SubmitTransaction;
  /** Stored states to look at for local parties: every usable key of this browser. */
  localAccounts: string[];
  /** What the tracker says is missing, for `BundleIncompleteError`'s message. */
  missing?: string[];
  /** Skip the checks that save a fee (tests only: to see the chain's own refusal). */
  skipChecks?: boolean;
  listStates?: (accountPublicKey: string) => AccountAssetStateRecord[];
  readState?: (
    accountPublicKey: string,
    assetId: string,
  ) => AccountAssetStateRecord | null;
  persistState?: (record: AccountAssetStateRecord) => void;
  /** Defaults to `restoreAccountAssetState`. */
  restoreState?: (stateBytes: string) => AccountAssetState;
  onProgress?: (step: SubmitBundleStep) => void;
}

export interface BundleLocalParty {
  accountPublicKey: string;
  assetId: string;
  legId: number;
  role: PartyRole;
  /** `committed` from its event, or `flagged`: left handed over for the state check. */
  status: 'committed' | 'flagged';
  /** The record now in storage. */
  record: AccountAssetStateRecord;
}

export interface SubmitBundleResult extends TransactionResult {
  settlementId: string;
  proofBytes: number;
  proofCount: number;
  submitter: string;
  localParties: BundleLocalParty[];
  chainRecord: ChainRecord;
}

// ============================================================================
// Errors
// ============================================================================

/** The library refused to build the bundle: a proof is missing or doesn't fit. Nothing sent. */
export class BundleIncompleteError extends Error {
  /** The library's message, to show as a detail (never parsed). */
  readonly detail: string;

  constructor(missing: string[] | undefined, cause: unknown) {
    super(
      missing && missing.length > 0
        ? `Not complete yet. Missing: ${missing.join(', ')}.`
        : 'The proofs do not make a complete bundle.',
      { cause },
    );
    this.name = 'BundleIncompleteError';
    this.detail = errorText(cause);
  }
}

export type BundleRefusalReason =
  | 'alreadyOnChain'
  | 'expired'
  | 'partyProofExpired'
  | 'partyStateSpent'
  | 'otherSettlement';

/** A check against the chain says the bundle would be refused. Nothing was sent. */
export class BundleRefusedLocallyError extends Error {
  readonly reason: BundleRefusalReason;
  readonly legId?: number;
  readonly role?: PartyRole;

  constructor(
    reason: BundleRefusalReason,
    detail: { legId?: number; role?: PartyRole } = {},
  ) {
    super(
      reason === 'alreadyOnChain'
        ? 'This transfer is already on chain.'
        : reason === 'expired'
          ? 'This draft’s proof is too old to submit (older than 24 hours). Create it again.'
          : reason === 'otherSettlement'
            ? 'This bundle is for another transfer.'
            : reason === 'partyProofExpired'
              ? `The proof of leg ID ${detail.legId} (${detail.role}) is too old to submit. Ask them for a new proof.`
              : `The party of leg ID ${detail.legId} (${detail.role}) has already updated that balance. Ask them for a new proof.`,
    );
    this.name = 'BundleRefusedLocallyError';
    this.reason = reason;
    if (detail.legId !== undefined) this.legId = detail.legId;
    if (detail.role !== undefined) this.role = detail.role;
  }
}

// ============================================================================
// Service
// ============================================================================

interface PartyProof {
  role: PartyRole;
  legId: number;
  proof: string;
  nullifier: string;
  updatedCommitment: string;
  kind: StateUpdateKind;
  rootBlock: number;
}

interface LocalSlot {
  party: PartyProof;
  accountPublicKey: string;
  assetId: string;
}

/**
 * The bundle file for another submitter: `InstantSettlementProofBuilder` over the draft's
 * settlement proof and the collected proofs (keyless).
 * @throws BundleIncompleteError when the library refuses the set (`InvalidInput`)
 */
export async function buildSettlementBundle(params: {
  draft: SettlementDraftV1;
  proofs: DraftProofEntry[];
  dart: Pick<DartKeylessApi, 'instantSettlementProof'>;
  missing?: string[];
}): Promise<SettlementBundleV1> {
  const { draft, proofs, dart, missing } = params;
  const of = (role: DraftProofEntry['role']) =>
    proofs.filter((p) => p.role === role).map((p) => p.proof);
  let built: Awaited<ReturnType<DartKeylessApi['instantSettlementProof']>>;
  try {
    built = await dart.instantSettlementProof({
      settlementProofHex: draft.settlementProof,
      senderProofs: of('sender'),
      receiverProofs: of('receiver'),
      mediatorProofs: of('mediator'),
    });
  } catch (err) {
    if (isDartError(err) && err.code === 'InvalidInput') {
      throw new BundleIncompleteError(missing, err);
    }
    throw err;
  }
  return {
    type: BUNDLE_TYPE,
    version: 1,
    genesisHash: draft.genesisHash,
    submitter: draft.submitter,
    settlementRef: built.settlementRef,
    legCount: built.legCount,
    proof: built.proofHex,
  };
}

/** The pre-submit checks of a draft's proofs, at the finalized head. */
async function checkAgainstChain(
  polkadotApi: ApiPromise,
  settlementRef: string,
  settlementRootBlock: number,
  parties: PartyProof[],
): Promise<void> {
  let failure: BundleRefusedLocallyError | undefined;
  try {
    const finalized = await readFinalizedBlock(polkadotApi);
    const status = await readSettlementStatus({
      polkadotApi,
      settlementRef,
      at: finalized.hash,
    });
    if (status !== 'absent') {
      failure = new BundleRefusedLocallyError('alreadyOnChain');
    }
    /** Expired at F: the root is gone at a finalized block, or older than the maximum age. */
    const expired = async (tree: 'asset' | 'account', rootBlock: number) => {
      const expires = await rootExpiresAt({
        polkadotApi,
        tree,
        rootBlock,
        at: finalized.hash,
      });
      return expires === null
        ? rootBlock <= finalized.number
        : finalized.now > expires;
    };
    if (!failure && (await expired('asset', settlementRootBlock))) {
      failure = new BundleRefusedLocallyError('expired');
    }
    for (const p of parties) {
      if (failure) break;
      if (await expired('account', p.rootBlock)) {
        failure = new BundleRefusedLocallyError('partyProofExpired', {
          legId: p.legId,
          role: p.role,
        });
      }
    }
    if (!failure && parties.length > 0) {
      const spent = await queryNullifiersSpent({
        polkadotApi,
        nullifiers: parties.map((p) => p.nullifier),
        at: finalized.hash,
      });
      const first = parties.find((p) => spent.get(p.nullifier));
      if (first) {
        failure = new BundleRefusedLocallyError('partyStateSpent', {
          legId: first.legId,
          role: first.role,
        });
      }
    }
  } catch (err) {
    console.warn(
      '[submitInstantSettlementBundle] Chain checks skipped (read failed):',
      err,
    );
    return;
  }
  if (failure) throw failure;
}

/**
 * Bundles the proofs (or takes a ready bundle) and submits it, signed by `submitter`.
 * @throws BundleIncompleteError, BundleRefusedLocallyError before anything is sent
 * @throws StateInUseError when an action holds a local party's state
 * @throws InstantSettlementRefusedError (`staleParties: []`) when the chain refused it in a block
 * @throws SettlementOutcomeUnknownError when it may or may not have landed
 * @throws the submission error when it was never sent (wallet refusal, `expectedSigner`)
 */
export async function submitInstantSettlementBundle(
  params: SubmitBundleParams,
): Promise<SubmitBundleResult> {
  const {
    source,
    submitter,
    polkadotApi,
    dart,
    submitTransaction,
    localAccounts,
    missing,
    skipChecks,
    listStates = listAccountAssetStates,
    readState = getAccountAssetState,
    persistState = saveAccountAssetState,
    restoreState = restoreAccountAssetState,
    onProgress,
  } = params;
  const ref = params.settlementRef.toLowerCase();

  // 1. The bundle, and each party proof's public values.
  onProgress?.('checking');
  const parties: PartyProof[] = [];
  let mediatorCount = 0;
  let bundleHex: string;
  let memo: string | null = null;
  let rootBlock = 0;
  if ('bundleHex' in source) {
    const read = await dart.readInstantSettlementProof({
      proofHex: source.bundleHex,
    });
    if (read.settlementRef !== ref) {
      throw new BundleRefusedLocallyError('otherSettlement');
    }
    bundleHex = source.bundleHex;
  } else {
    const settlement = await dart.readSettlementProof({
      proofHex: source.settlementProofHex,
    });
    if (settlement.settlementRef !== ref) {
      throw new BundleRefusedLocallyError('otherSettlement');
    }
    memo = settlement.memoText ?? null;
    rootBlock = settlement.rootBlock;
    for (const entry of source.proofs) {
      if (entry.role === 'mediator') {
        mediatorCount += 1;
        continue;
      }
      const read = await dart.readInstantProof({
        role: entry.role,
        proofHex: entry.proof,
      });
      parties.push({
        role: entry.role,
        legId: read.legRef.legId,
        proof: entry.proof,
        nullifier: read.nullifier!,
        updatedCommitment: read.updatedCommitment!,
        kind: read.updateKind!,
        rootBlock: read.rootBlock!,
      });
    }
    onProgress?.('bundling');
    try {
      const built = await dart.instantSettlementProof({
        settlementProofHex: source.settlementProofHex,
        senderProofs: parties
          .filter((p) => p.role === 'sender')
          .map((p) => p.proof),
        receiverProofs: parties
          .filter((p) => p.role === 'receiver')
          .map((p) => p.proof),
        mediatorProofs: source.proofs
          .filter((p) => p.role === 'mediator')
          .map((p) => p.proof),
      });
      bundleHex = built.proofHex;
    } catch (err) {
      if (isDartError(err) && err.code === 'InvalidInput') {
        throw new BundleIncompleteError(missing, err);
      }
      throw err;
    }

    // 2. Checks that save a fee.
    if (!skipChecks) {
      await checkAgainstChain(polkadotApi, ref, rootBlock, parties);
    }
  }

  // 3. Local parties: a stored record handed over for this bundle, by its pending commitment.
  const local: LocalSlot[] = [];
  for (const party of parties) {
    for (const account of localAccounts) {
      const record = listStates(account).find(
        (r) =>
          r.pendingTx?.handedOver?.settlementRef.toLowerCase() === ref &&
          pendingCommitmentOf(r, restoreState) === party.updatedCommitment,
      );
      if (record) {
        local.push({
          party,
          accountPublicKey: account,
          assetId: record.assetId,
        });
        break;
      }
    }
  }

  return withStateLocks(local, async () => {
    // 4. Submit. Nothing is written before or at signing.
    onProgress?.('submitting');
    const tx =
      polkadotApi.tx.confidentialAssets.executeInstantSettlement(bundleHex);
    let result: TransactionResult;
    try {
      result = await submitTransaction({
        tx,
        tag: 'confidentialAssets.executeInstantSettlement',
        expectedSigner: submitter,
      });
      if (extrinsicFailure(result.events, polkadotApi) !== undefined) {
        throw new TransactionError({
          stage: 'included',
          events: result.events,
        });
      }
    } catch (err) {
      const outcome = outcomeFromError(err, polkadotApi);
      if (outcome.kind === 'unknown') {
        throw new SettlementOutcomeUnknownError(
          ref,
          err instanceof TransactionOutcomeUnknownError
            ? err
            : new TransactionOutcomeUnknownError(outcome.error),
        );
      }
      const refusal = refusedDispatchError(err, polkadotApi);
      if (refusal) {
        throw new InstantSettlementRefusedError(refusal, ref, [], err);
      }
      throw err;
    }

    // 5. Each local party from its own event.
    const updates = findInstantAffirmationUpdates(
      result.events,
      polkadotApi,
      ref,
    );
    const localParties: BundleLocalParty[] = local.map((slot) => {
      const record = readState(slot.accountPublicKey, slot.assetId)!;
      const base = {
        accountPublicKey: slot.accountPublicKey,
        assetId: slot.assetId,
        legId: slot.party.legId,
        role: slot.party.role,
      };
      const update = instantUpdateOf(
        updates,
        slot.party.role,
        slot.party.legId,
      );
      if (!update || !record) {
        return { ...base, status: 'flagged' as const, record };
      }
      try {
        return withRestoredState(
          record.stateBytes,
          (state) => {
            const settled = settleRecord(record, state, {
              kind: 'success',
              leafIndex: update.leafIndex,
              commitment: update.commitment,
            });
            if (settled.error !== undefined) {
              return { ...base, status: 'flagged' as const, record };
            }
            persistState(settled.record);
            return {
              ...base,
              status: 'committed' as const,
              record: settled.record,
            };
          },
          restoreState,
        );
      } catch (err) {
        console.warn(
          '[submitInstantSettlementBundle] A local party stays handed over:',
          err,
        );
        return { ...base, status: 'flagged' as const, record };
      }
    });

    // 6. The public record.
    const stateEvents = readAccountStateUpdates(result.events, polkadotApi);
    if ('bundleHex' in source) {
      mediatorCount = result.events.filter(({ event }) =>
        polkadotApi.events.confidentialAssets.MediatorAffirmed.is(event),
      ).length;
    }
    const settlementId = ref;
    const chainUpdates =
      'bundleHex' in source
        ? stateEvents
            .filter((e) => e.legRef?.settlementId.toLowerCase() === ref)
            .map((e) =>
              stateUpdate({
                label: `Leg ID ${e.legRef!.legId}, ${e.kind === 'InstantSenderAffirmation' ? 'sender' : 'receiver'}`,
                kind: e.kind,
                publicValues: null,
                rootBlock: null,
                legRef: e.legRef,
                event: e,
              }),
            )
        : parties.map((p) =>
            stateUpdate({
              label: `Leg ID ${p.legId}, ${p.role}`,
              kind: p.kind,
              publicValues: {
                nullifier: p.nullifier,
                updatedCommitment: p.updatedCommitment,
              },
              rootBlock: p.rootBlock,
              legRef: { settlementId, legId: p.legId },
              event: matchUpdateEvent(stateEvents, { nullifier: p.nullifier }),
            }),
          );
    const proofCount =
      'bundleHex' in source
        ? chainUpdates.length + mediatorCount
        : parties.length + mediatorCount;
    const chainRecord = recordOf(
      envelopeOf('executeInstantSettlement', result, polkadotApi),
      { bytes: hexByteLength(bundleHex), count: proofCount },
      chainUpdates,
      {
        ...settlementDetailsOf(
          'executeInstantSettlement',
          result.events,
          polkadotApi,
          { settlementId, memo, rootBlock },
        ),
        mediatorAcceptances: mediatorCount,
      },
    );

    return {
      ...result,
      settlementId,
      proofBytes: hexByteLength(bundleHex),
      proofCount,
      submitter,
      localParties,
      chainRecord,
    };
  });
}

/** The record's pending commitment, or undefined when it holds none or doesn't decode. */
function pendingCommitmentOf(
  record: AccountAssetStateRecord,
  restoreState: (stateBytes: string) => AccountAssetState,
): string | undefined {
  try {
    return withRestoredState(
      record.stateBytes,
      (state) => state.pendingCommitment(),
      restoreState,
    );
  } catch {
    return undefined;
  }
}
