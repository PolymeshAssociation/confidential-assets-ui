/**
 * Confidential Asset Minting Service
 *
 * Mints tokens of a confidential asset to its issuer's account. The minting proof leaves a
 * pending state in the account's `AccountAssetState`; the transaction's outcome settles it
 * (`submitWithPendingState`): persisted flagged `pendingUnknown` before the transaction is sent,
 * then committed with the `AccountStateUpdated` event's leaf index and commitment
 * on success, discarded when refused, kept and flagged `pendingUnknown` when unknown.
 */

import { saveAccountAssetState } from '@/services/storage/assetStorage';
import { readAccountStateUpdates } from '@/services/transaction/events';
import { refusedDispatchError } from '@/services/transaction/outcome';
import type {
  SubmitTransaction,
  TransactionResult,
} from '@/services/transaction/types';
import type { AccountAssetStateRecord } from '@/types/asset';
import { hexByteLength } from '@/utils/hex';
import type { ApiPromise } from '@polkadot/api';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import type { ChainRecord } from './chainRecord';
import {
  envelopeOf,
  matchUpdateEvent,
  recordOf,
  stateUpdate,
} from './chainRecord';
import type { DartApi } from './dartApi';
import { submitWithPendingState } from './helpers';
import {
  buildStateProof,
  flagStaleAfterRefusal,
  openSpendableState,
  requireLeafIndex,
} from './spendableState';
import { assertStateCurrent } from './stateHealth';
import { withStateLock } from './stateLock';

export interface MintAssetParams {
  /**
   * User's on-chain Polymesh identity (DID) as 0x-prefixed hex string or 32 bytes
   */
  did: string | Uint8Array;
  /**
   * Amount to mint, in the asset's smallest unit (`parseAmount(input, decimals)`)
   */
  amount: bigint;
  /**
   * The stored account asset state record of the issuer's account for this asset
   */
  record: AccountAssetStateRecord;
  /**
   * Polkadot API instance from SDK
   */
  polkadotApi: ApiPromise;
  /**
   * The holder of the confidential account's keys (the DART worker in the browser).
   */
  dart: DartApi;
  /**
   * Transaction submission function from useTransaction hook
   */
  submitTransaction: SubmitTransaction;
  /**
   * Persists the settled account state record. Defaults to `saveAccountAssetState`
   * (localStorage). Called with the pending state (flagged) before submitting, and with the
   * settled state after.
   */
  persistState?: (record: AccountAssetStateRecord) => void;

  /**
   * Progress callbacks for each step
   */
  onGeneratingProof?: () => void;
  onSubmittingTransaction?: () => void;
}

export interface MintAssetResult extends TransactionResult {
  /**
   * The settled account state record (already persisted)
   */
  accountAssetState: AccountAssetStateRecord;
  /**
   * The account's balance after the mint, in the smallest unit
   */
  balance: bigint;
  /**
   * New leaf index from the transaction's event (decimal string)
   */
  leafIndex: string;
  /** The public record of the mint: account, asset and amount are public. */
  chainRecord: ChainRecord;
}

/**
 * Mint confidential asset tokens
 *
 * 1. Restore the account asset state and check it can be spent (`assertSpendable`), and that
 *    the finalized chain has not spent its nullifier (`assertStateCurrent`)
 * 2. Read the account leaf path's data and build the path, then the minting proof, in the
 *    worker (`dartHandler.ts`:
 *    `state.assetMintingProof(keys, path, did, amount)`), which returns the state with its
 *    pending update
 * 3. Submit `confidentialAssets.mintAsset`
 * 4. Settle the pending state with the outcome and persist the record; after a
 *    `NullifierAlreadyUsed` refusal, flag it `stale` (as the leg proofs do)
 *
 * Runs under the account state's lock (`withStateLock`): read `record` right before calling,
 * with no `await` in between.
 *
 * @throws StateInUseError if another action holds this account state
 * @throws StateNotSpendableError before any proof is built if the last outcome is unknown
 * @throws StateStaleError before any proof is built if the chain shows the state spent (the
 *   record is saved flagged `stale`)
 * @throws the chain error if the state can't be checked (nothing changed)
 * @throws the submission error if the chain refused the mint (pending state discarded; on
 *   `NullifierAlreadyUsed` the record is also flagged `stale`, as the leg proofs do)
 * @throws TransactionOutcomeUnknownError if the outcome is unknown (record flagged
 *   `pendingUnknown`)
 */
export async function mintConfidentialAsset(
  params: MintAssetParams,
): Promise<MintAssetResult> {
  const { did, amount, record, persistState = saveAccountAssetState } = params;

  if (typeof amount !== 'bigint' || amount <= 0n) {
    throw new Error('The amount to mint must be greater than zero.');
  }

  const didBytes = typeof did === 'string' ? hexToU8a(did) : did;
  if (didBytes.length !== 32) {
    throw new Error(
      `DID must be exactly 32 bytes, got ${didBytes.length} bytes. DID hex: ${u8aToHex(didBytes)}`,
    );
  }

  // One action at a time on this account state (taken before the first await).
  return withStateLock(record.accountPublicKey, record.assetId, () =>
    mintFromState(params, record, didBytes, persistState),
  );
}

async function mintFromState(
  params: MintAssetParams,
  record: AccountAssetStateRecord,
  didBytes: Uint8Array,
  persistState: (record: AccountAssetStateRecord) => void,
): Promise<MintAssetResult> {
  const {
    amount,
    polkadotApi,
    dart,
    submitTransaction,
    onGeneratingProof,
    onSubmittingTransaction,
  } = params;
  let state = openSpendableState(record);
  try {
    await assertStateCurrent({ polkadotApi, record, state, persistState });

    const currentLeafIndex = requireLeafIndex(state);

    onGeneratingProof?.();
    let built: Awaited<ReturnType<DartApi['assetMintingProof']>>;
    ({ state, built } = await buildStateProof({
      dart,
      polkadotApi,
      state,
      leafIndex: currentLeafIndex,
      build: ({ stateBytes, pathBytes }) =>
        dart.assetMintingProof({
          stateBytes,
          pathBytes,
          did: didBytes,
          amount,
        }),
    }));
    const { proofHex, transition, publicValues } = built;

    onSubmittingTransaction?.();
    const tx = polkadotApi.tx.confidentialAssets.mintAsset(proofHex);
    // The last record written, to flag it `stale` after a NullifierAlreadyUsed refusal.
    let last: AccountAssetStateRecord | undefined;
    const persist = (r: AccountAssetStateRecord) => {
      persistState(r);
      last = r;
    };
    // Persists the pending state (flagged) before sending, then the settled one.
    let submitted: Awaited<ReturnType<typeof submitWithPendingState>>;
    try {
      submitted = await submitWithPendingState({
        record,
        state,
        persistState: persist,
        submit: ({ onSigned }) =>
          submitTransaction({
            tx,
            tag: 'confidentialAssets.mintAsset',
            onSigned,
          }),
        polkadotApi,
        transition,
      });
    } catch (err) {
      const refusal = refusedDispatchError(err, polkadotApi);
      if (refusal) flagStaleAfterRefusal({ refusal, last, persistState });
      throw err;
    }
    const { result, record: settledRecord, leafIndex } = submitted;

    const event = matchUpdateEvent(
      readAccountStateUpdates(result.events, polkadotApi),
      { nullifier: publicValues.nullifier },
    );
    const chainRecord = recordOf(
      envelopeOf('mintAsset', result, polkadotApi),
      { bytes: hexByteLength(proofHex), count: 1 },
      [
        stateUpdate({
          kind: transition.kind,
          publicValues,
          rootBlock: transition.rootBlock,
          event,
          publicAccount: record.accountPublicKey,
          publicAssetId: record.assetId,
          publicAmount: amount.toString(),
        }),
      ],
      null,
    );

    return {
      ...result,
      accountAssetState: settledRecord,
      balance: state.balance(),
      leafIndex: leafIndex.toString(),
      chainRecord,
    };
  } finally {
    state.free();
  }
}
