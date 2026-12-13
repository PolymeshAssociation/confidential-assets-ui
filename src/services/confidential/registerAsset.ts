/**
 * Confidential Asset Registration Service
 *
 * Registers an account's keys with a confidential asset. A registration has no pending state:
 * on success the state's leaf index is set (`setLeafIndex`) from the transaction's
 * `ConfidentialAssets.AccountStateUpdated` event. The registration state is deterministic, so
 * when the chain already has the registration the state is rebuilt from the keys with no
 * transaction (the resolver finds its leaf).
 */

import {
  deleteAccountAssetState,
  getAccountAssetState,
  saveAccountAssetState,
} from '@/services/storage/assetStorage';
import { readAccountStateUpdates } from '@/services/transaction/events';
import {
  TransactionOutcomeUnknownError,
  submitForOutcome,
} from '@/services/transaction/outcome';
import type {
  SubmitTransaction,
  TransactionResult,
} from '@/services/transaction/types';
import type { AccountAssetStateRecord, PendingTxInfo } from '@/types/asset';
import { hexByteLength } from '@/utils/hex';
import type { ApiPromise } from '@polkadot/api';
import { AccountAssetState } from '@polymesh/dart-wasm';
import { readIsRegisteredForAsset } from './chainReads';
import type { ChainRecord } from './chainRecord';
import {
  envelopeOf,
  matchUpdateEvent,
  recordOf,
  stateUpdate,
} from './chainRecord';
import type { DartApi } from './dartApi';
import { readFinalizedBlock } from './finalizedBlock';
import { canRegisterAgain, stateRecord } from './helpers';
import { withStateLock } from './stateLock';

export interface RegisterAssetParams {
  /**
   * Asset ID to register with
   */
  assetId: number;
  /**
   * User's on-chain Polymesh identity (DID) as 0x-prefixed hex string
   */
  did: string;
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
   * Persists the account state record. Defaults to `saveAccountAssetState` (localStorage).
   * Called before signing (flagged), once signed, and with the settled record.
   */
  persistState?: (record: AccountAssetStateRecord) => void;
  /** Reads the stored record. Defaults to `getAccountAssetState` (localStorage). */
  readState?: (
    accountPublicKey: string,
    assetId: string,
  ) => AccountAssetStateRecord | null;
  /** Removes the stored record. Defaults to `deleteAccountAssetState` (localStorage). */
  removeState?: (accountPublicKey: string, assetId: string) => void;

  /**
   * Optional callbacks for proof generation status
   */
  onProofGenerating?: () => void;
  onProofGenerated?: () => void;
}

export interface RegisterAssetResult extends TransactionResult {
  /**
   * Account asset state record (already persisted)
   */
  accountAssetState: AccountAssetStateRecord;
  /**
   * Leaf index from registration (decimal string)
   */
  leafIndex: string;
  /** The public record of the registration: account, asset and counter are public. */
  chainRecord: ChainRecord;
}

/** Thrown when this device already holds a usable state for the account and asset. */
export class StateAlreadySavedError extends Error {
  constructor() {
    super(
      'This account already has a saved state for this asset on this device.',
    );
    this.name = 'StateAlreadySavedError';
  }
}

/**
 * Thrown when the chain already has the registration. Nothing was sent: the state derived from
 * the keys was saved flagged, and the resolver (`resolveAccountStates`, rule B2) sets its leaf
 * index once it finds the commitment among the account leaves.
 */
export class AlreadyRegisteredOnChainError extends Error {
  constructor() {
    super(
      'This account is already registered for this asset on chain. Its state is being restored from your keys.',
    );
    this.name = 'AlreadyRegisteredOnChainError';
  }
}

/**
 * Register a confidential account with an asset
 *
 * Builds `keys.accountAssetRegistration(assetId, did)` in the worker (`dartHandler.ts`), which
 * returns its batched proof and its state's bytes, submits the proof with
 * `registerAccountAssets`, and sets the state's leaf index (`setLeafIndex`) from the
 * transaction's `AccountStateUpdated` event.
 *
 * Under the account state's lock (`withStateLock`), in this order:
 * 1. re-reads the stored record and refuses to overwrite a usable state (`canRegisterAgain`);
 * 2. builds the registration and its state (deterministic from the keys);
 * 3. reads `confidentialAssets.accountAssetRegistrations(accountPublicKey, assetId)` at the
 *    finalized head. If the chain already has it, sends nothing: saves the state flagged
 *    (`pendingTx.kind = 'AccountAssetRegistration'`) for the resolver to find its leaf, and
 *    throws `AlreadyRegisteredOnChainError`;
 * 4. saves the state flagged `pendingUnknown` and `awaitingSignature` before the wallet is
 *    asked to sign, and again without `awaitingSignature` (with the era's end) once signed;
 * 5. settles: success → leaf index set, saved unflagged; refused → the stored record is put
 *    back as it was (or removed); unknown → stays flagged, `TransactionOutcomeUnknownError`.
 *
 * @throws StateInUseError if another action holds this account state
 * @throws StateAlreadySavedError if this device already has a usable state for the asset
 * @throws AlreadyRegisteredOnChainError if the chain already has the registration
 * @throws the persist error before signing (nothing was sent)
 * @throws the submission error when refused, TransactionOutcomeUnknownError when unknown
 */
export async function registerConfidentialAsset(
  params: RegisterAssetParams,
): Promise<RegisterAssetResult> {
  const {
    assetId,
    did,
    polkadotApi,
    dart,
    submitTransaction,
    persistState = saveAccountAssetState,
    readState = getAccountAssetState,
    removeState = deleteAccountAssetState,
    onProofGenerating,
    onProofGenerated,
  } = params;

  // Safe before the lock: the record is re-read inside it.
  const { accountPublicKey } = await dart.publicKeys();
  const assetKey = assetId.toString();

  // One action at a time on this account state.
  return withStateLock(accountPublicKey, assetId, async () => {
    // Re-check inside the lock: the caller's check ran before it.
    const existing = readState(accountPublicKey, assetKey);
    if (!canRegisterAgain(existing)) throw new StateAlreadySavedError();

    onProofGenerating?.();
    const { proofHex, stateBytes } = await dart.accountAssetRegistration({
      assetId,
      did,
    });
    const state = AccountAssetState.fromBytes(stateBytes);
    try {
      onProofGenerated?.();

      const baseRecord = {
        version: 1 as const,
        accountPublicKey,
        assetId: assetKey,
      };
      let pendingTx: PendingTxInfo = {
        kind: 'AccountAssetRegistration',
        rootBlock: null,
      };

      const finalized = await readFinalizedBlock(polkadotApi);
      const registered = await readIsRegisteredForAsset(
        await polkadotApi.at(finalized.hash),
        accountPublicKey,
        assetId,
      );
      if (registered) {
        persistState(
          stateRecord(baseRecord, state, { pendingUnknown: true, pendingTx }),
        );
        throw new AlreadyRegisteredOnChainError();
      }

      // Saved before signing: a closed tab leaves a record the resolver settles.
      persistState(
        stateRecord(baseRecord, state, {
          pendingUnknown: true,
          awaitingSignature: true,
          pendingTx,
        }),
      );

      const tx =
        polkadotApi.tx.confidentialAssets.registerAccountAssets(proofHex);
      const { outcome, result, error } = await submitForOutcome(
        () =>
          submitTransaction({
            tx,
            tag: 'confidentialAssets.registerAccountAssets',
            onSigned: (info) => {
              const signedTx = { ...pendingTx, ...info };
              persistState(
                stateRecord(baseRecord, state, {
                  pendingUnknown: true,
                  pendingTx: signedTx,
                }),
              );
              pendingTx = signedTx;
            },
          }),
        polkadotApi,
      );

      switch (outcome.kind) {
        case 'refused':
          if (existing) persistState(existing);
          else removeState(accountPublicKey, assetKey);
          throw error ?? new Error(outcome.error ?? 'Registration refused');
        case 'unknown':
          persistState(
            stateRecord(baseRecord, state, { pendingUnknown: true, pendingTx }),
          );
          throw new TransactionOutcomeUnknownError(outcome.error);
        case 'success': {
          if (outcome.commitment !== state.commitment()) {
            // The event is not this registration's leaf: keep the state unregistered until it
            // is checked against the chain.
            persistState(
              stateRecord(baseRecord, state, {
                pendingUnknown: true,
                pendingTx,
              }),
            );
            throw new TransactionOutcomeUnknownError(
              `the AccountStateUpdated commitment ${outcome.commitment} is not this registration's`,
            );
          }
          state.setLeafIndex(outcome.leafIndex);
          const record = stateRecord(baseRecord, state);
          persistState(record);
          const commitment = state.commitment();
          const chainRecord = recordOf(
            envelopeOf('registerAccountAssets', result!, polkadotApi),
            { bytes: hexByteLength(proofHex), count: 1 },
            [
              stateUpdate({
                kind: 'AccountAssetRegistration',
                publicValues: {
                  nullifier: null,
                  updatedCommitment: commitment,
                },
                rootBlock: null,
                event: matchUpdateEvent(
                  readAccountStateUpdates(result!.events, polkadotApi),
                  { commitment },
                ),
                publicAccount: accountPublicKey,
                publicAssetId: assetKey,
                publicCounter: state.counter(),
              }),
            ],
            null,
          );
          return {
            ...result!,
            accountAssetState: record,
            leafIndex: outcome.leafIndex.toString(),
            chainRecord,
          };
        }
      }
    } finally {
      state.free();
    }
  });
}
