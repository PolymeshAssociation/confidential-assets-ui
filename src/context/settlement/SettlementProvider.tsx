/**
 * Settlement Provider
 *
 * Manages confidential asset settlement state and operations
 */

import { startOperationToast } from '@/context/operationToast';
import {
  SignerChangedError,
  TransactionOutcomeUnknownError,
} from '@/context/transaction';
import { useAsset } from '@/hooks/useAsset';
import { useChainRecordStore } from '@/hooks/useChainRecords';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useKeyHolderBounds } from '@/hooks/useKeyHolderBounds';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useTransaction } from '@/hooks/useTransaction';
import { readSettlementStatus } from '@/services/confidential/chainReads';
import type { LegStateProofKind } from '@/services/confidential/dartApi';
import { dartWorker } from '@/services/confidential/dartWorkerClient';
import { readStoredState } from '@/services/confidential/helpers';
import {
  affirmSettlementInstantReceiver,
  affirmSettlementInstantSender,
  affirmSettlementMediator,
  affirmSettlementReceiver,
  affirmSettlementSender,
  claimAssets as claimAssetsService,
  createSettlementDraft,
  createSettlement as createSettlementService,
  decryptSettlementLegs,
  decryptSettlement as decryptSettlementService,
  executeInstantSettlement,
  InstantSettlementRefusedError,
  LegProofRefusedError,
  NotInvolvedInLegError,
  querySettlementLegIds,
  revertReceiverAffirmation as revertReceiverAffirmationService,
  revertSenderAffirmation as revertSenderAffirmationService,
  SettlementOutcomeUnknownError,
  submitInstantSettlementBundle,
  updateSenderCounter as updateSenderCounterService,
  withdrawHandedOverProof,
  type InstantSettlementLeg,
  type ISettlementLeg,
  type LegDecryptBounds,
  type LegStateProofParams,
  type SettlementBundleV1,
  type SettlementOperationResult,
  type SubmitBundleParams,
  type SubmitBundleStep,
} from '@/services/confidential/settlement';
import { buildLegInput } from '@/services/confidential/settlement/legInputs';
import {
  creatorRolesForLeg,
  mergeRoles,
} from '@/services/confidential/settlement/roles';
import {
  isNullifierUsedRefusal,
  resyncAfterNullifierUsed,
} from '@/services/confidential/spendableState';
import { StateStaleError } from '@/services/confidential/stateErrors';
import { resolveAccountStates } from '@/services/confidential/stateHealth';
import {
  getAccountAssetState,
  listAccountAssetStates,
} from '@/services/storage/assetStorage';
import type { SettlementDraftRecord } from '@/services/storage/draftStorage';
import {
  DraftStorageFullError,
  getDraftRecord,
  saveDraftRecord,
} from '@/services/storage/draftStorage';
import {
  getSettlement,
  listSettlementsByAccount,
  saveSettlement,
} from '@/services/storage/settlementStorage';
import { refusalOf } from '@/services/transaction/outcome';
import type { PartyRole } from '@/types/roles';
import type {
  DecryptedLegResult,
  LegAffirmationStatus,
  LegStatus,
  SettlementDetailsChainData,
  SettlementRecord,
  SettlementRole,
} from '@/types/settlement';
import { getErrorMessage, isPasswordEntryCancelled } from '@/utils/error';
import { normalizeHexKey } from '@/utils/hex';
import { sameAccount } from '@/utils/sameAccount';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import { decryptSummary } from './decryptSummary';
import { SettlementContext } from './SettlementContext';
import { settlementFailureNotice } from './settlementFailure';
import type {
  CreateDraftInput,
  CreateDraftOutput,
  CreateSettlementInput,
  CreateSettlementOutput,
  LegActionParams,
  MediatorActionParams,
  SettleInstantlyInput,
  SettleInstantlyOutput,
  SubmitDraftOutput,
} from './types';

/** The services that spend the account's state, with their notification copy. */
const STATE_ACTIONS: Record<
  LegStateProofKind,
  {
    run: (p: LegStateProofParams) => Promise<SettlementOperationResult>;
    id: string;
    title: string;
    successTitle: string;
    successMessage: string;
    failureTitle: string;
  }
> = {
  senderAffirmation: {
    run: affirmSettlementSender,
    id: 'settlement-affirm-sender',
    title: 'Affirming as sender',
    successTitle: 'Sender affirmation complete',
    successMessage: 'Transfer affirmed successfully',
    failureTitle: 'Affirmation failed',
  },
  receiverAffirmation: {
    run: affirmSettlementReceiver,
    id: 'settlement-affirm-receiver',
    title: 'Affirming as receiver',
    successTitle: 'Receiver affirmation complete',
    successMessage: 'Transfer affirmed successfully',
    failureTitle: 'Affirmation failed',
  },
  receiverClaim: {
    run: claimAssetsService,
    id: 'settlement-claim',
    title: 'Claiming assets',
    successTitle: 'Assets claimed',
    successMessage: 'Assets successfully claimed to your account',
    failureTitle: 'Claim failed',
  },
  senderCounterUpdate: {
    run: updateSenderCounterService,
    id: 'settlement-update-counter',
    title: 'Updating counter',
    successTitle: 'Counter updated',
    successMessage: 'Transaction counter updated successfully',
    failureTitle: 'Update failed',
  },
  senderRevertAffirmation: {
    run: revertSenderAffirmationService,
    id: 'settlement-revert',
    title: 'Reverting affirmation',
    successTitle: 'Affirmation reverted',
    successMessage:
      'The amount is back in your balance. A pending transfer is now rejected.',
    failureTitle: 'Revert failed',
  },
  instantSenderAffirmation: {
    run: affirmSettlementInstantSender,
    id: 'settlement-instant-sender',
    title: 'Affirming and settling',
    successTitle: 'Transfer settled',
    successMessage:
      'The amount left your balance. No counter update is needed.',
    failureTitle: 'Settlement failed',
  },
  instantReceiverAffirmation: {
    run: affirmSettlementInstantReceiver,
    id: 'settlement-instant-receiver',
    title: 'Affirming and settling',
    successTitle: 'Transfer settled',
    successMessage: 'The amount is in your balance. No claim is needed.',
    failureTitle: 'Settlement failed',
  },
  receiverRevertAffirmation: {
    run: revertReceiverAffirmationService,
    id: 'settlement-revert-receiver',
    title: 'Taking back affirmation',
    successTitle: 'Affirmation taken back',
    successMessage:
      'Your affirmation was taken back. A pending transfer is now rejected.',
    failureTitle: 'Reject failed',
  },
};

export function SettlementProvider({ children }: { children: ReactNode }) {
  const { polkadotApi, genesisHash, selectedAccount } = usePolymesh();
  const {
    keys: localKeys,
    selectedKey,
    executeWithKey,
    executeWithStoredKey,
  } = useConfidentialKey();
  const { submitTransaction, bindSigner } = useTransaction();
  // The session's public records of the transactions made here (display only).
  const chainRecords = useChainRecordStore();
  const { refreshRegisteredAssets, getAssetDetails, checkStateHealth } =
    useAsset();

  // Map of settlement IDs to their records
  const [settlements, setSettlements] = useState<Map<string, SettlementRecord>>(
    new Map(),
  );

  // The key-holder decryption bounds, shared with the console (`useKeyHolderBounds`).
  const { getBounds } = useKeyHolderBounds();

  // ============================================================================
  // Settlement records (localStorage)
  // ============================================================================

  const refreshSettlements = useCallback(() => {
    if (!selectedKey || !genesisHash) {
      setSettlements(new Map());
      return;
    }

    const records = listSettlementsByAccount(
      selectedKey.publicKey,
      genesisHash,
    );
    const newMap = new Map<string, SettlementRecord>();
    records.forEach((record) => {
      newMap.set(record.settlementId, record);
    });
    setSettlements(newMap);
  }, [selectedKey, genesisHash]);

  // Load settlements when the account or chain changes
  useEffect(() => {
    refreshSettlements();
  }, [refreshSettlements]);

  /** Records the transfers a leg scan found (see the context's doc comment). */
  const recordDiscoveredTransfers = useCallback(
    (
      accountPublicKey: string,
      transfers: {
        settlementId: string;
        roles: SettlementRole[];
        createdAtMs: number;
      }[],
    ) => {
      if (!selectedKey || !genesisHash) return;
      if (selectedKey.publicKey !== accountPublicKey) return;
      let changed = false;
      for (const { settlementId, roles, createdAtMs } of transfers) {
        if (roles.length === 0) continue;
        const existing = getSettlement(
          settlementId,
          accountPublicKey,
          genesisHash,
        );
        if (existing) {
          const merged = mergeRoles(existing.roles, roles);
          if (!merged) continue;
          saveSettlement({ ...existing, roles: merged });
        } else {
          saveSettlement({
            version: 1,
            settlementId,
            accountPublicKey,
            genesisHash,
            roles: [...roles],
            createdAt: Number.isFinite(createdAtMs) ? createdAtMs : Date.now(),
          });
        }
        changed = true;
      }
      if (changed) refreshSettlements();
    },
    [genesisHash, refreshSettlements, selectedKey],
  );

  /** Adds the roles found for a settlement to its record, creating the record if needed. */
  const recordRoles = useCallback(
    (settlementId: string, roles: Iterable<SettlementRole>) => {
      if (!selectedKey || !genesisHash) return;
      const found = [...roles];
      if (found.length === 0) return;

      const existing = getSettlement(
        settlementId,
        selectedKey.publicKey,
        genesisHash,
      );
      if (existing) {
        const merged = mergeRoles(existing.roles, found);
        if (!merged) return;
        saveSettlement({ ...existing, roles: merged });
      } else {
        saveSettlement({
          version: 1,
          settlementId,
          accountPublicKey: selectedKey.publicKey,
          genesisHash,
          roles: found,
          createdAt: Date.now(),
        });
      }
      refreshSettlements();
    },
    [genesisHash, refreshSettlements, selectedKey],
  );

  /**
   * The bounds for mediator/auditor decryption (`useKeyHolderBounds`: the key's amount limit
   * setting, default the supply bound, cached; `maxAssetId` fresh), read lazily: the services
   * call it only for a leg the account is not a party of.
   */
  const getDecryptBounds = useCallback(
    (refresh = false): Promise<LegDecryptBounds> => getBounds(refresh),
    [getBounds],
  );

  // ============================================================================
  // Create Settlement
  // ============================================================================

  const createSettlement = useCallback(
    async (params: CreateSettlementInput): Promise<CreateSettlementOutput> => {
      // Signed by the account selected now, or not at all (`bindSigner`).
      const submit = bindSigner();
      if (!polkadotApi) throw new Error('Not connected to chain');
      if (!selectedKey || !genesisHash) throw new Error('No key selected');

      const toast = startOperationToast({
        idPrefix: 'settlement-create',
        title: 'Creating transfer',
        message: 'Starting...',
      });

      // Every library object made here, freed in `finally`.
      const libraryObjects: { free(): void }[] = [];
      // The creator's roles across all legs, refined when the legs are decrypted.
      const roles = new Set<SettlementRole>();

      try {
        const serviceLegs: ISettlementLeg[] = [];

        for (const leg of params.legs) {
          // Fresh: see `buildLegInput`.
          const {
            assetDetails,
            assetState,
            senderPublicKeys,
            receiverPublicKeys,
          } = await buildLegInput(leg, getAssetDetails, libraryObjects);

          serviceLegs.push({
            amount: leg.amount,
            senderPublicKeys,
            receiverPublicKeys,
            assetState,
          });

          // The new leg takes the asset's current mediators and auditors.
          creatorRolesForLeg({
            senderEncryptionKey: leg.sender.encryptionPublicKey,
            receiverEncryptionKey: leg.receiver.encryptionPublicKey,
            assetMediators: assetDetails.mediators,
            assetAuditors: assetDetails.auditors,
            userPublicKey: selectedKey.publicKey,
            userEncryptionPublicKey: selectedKey.encryptionPublicKey,
          }).forEach((role) => roles.add(role));
        }

        const result = await createSettlementService({
          legs: serviceLegs,
          memo: params.memo,
          polkadotApi,
          // The proof needs no keys: no unlock, but it runs in the worker.
          dart: dartWorker.api(),
          submitTransaction: submit,
          onEncrypting: () => {
            params.onProgress?.('Building transfer...');
            toast.progress('Encrypting transfer amounts...');
          },
          onSubmitting: () => {
            params.onProgress?.('Submitting...');
            toast.progress('Submitting transfer instruction...');
          },
        });

        saveSettlement({
          version: 1,
          settlementId: result.settlementId,
          accountPublicKey: selectedKey.publicKey,
          genesisHash,
          roles: Array.from(roles),
          createdAt: Date.now(),
        });
        refreshSettlements();

        toast.succeed({
          title: 'Transfer created',
          message: `Transfer ID: ${result.settlementId}`,
        });

        params.onProgress?.('Complete');
        chainRecords?.remember(result.chainRecord, [
          { settlementId: result.settlementId },
        ]);

        return {
          settlementId: result.settlementId,
          txHash: result.txHash,
          blockNumber: result.blockNumber,
          memo: result.memo,
          legCount: result.legCount,
          chainRecord: result.chainRecord,
        };
      } catch (err) {
        if (isPasswordEntryCancelled(err)) {
          // Cancelled unlock: close the progress toast instead of showing a failure.
          toast.cancel();
          throw err;
        }
        if (err instanceof SettlementOutcomeUnknownError) {
          // The settlement may exist: keep its reference so the user can find it. The flag is
          // cleared once it is found on chain.
          try {
            saveSettlement({
              version: 1,
              settlementId: err.settlementRef,
              accountPublicKey: selectedKey.publicKey,
              genesisHash,
              roles: Array.from(roles),
              createdAt: Date.now(),
              outcomeUnknown: true,
            });
            refreshSettlements();
          } catch (saveErr) {
            // Still show the outcome notice below, with the reference to look up.
            console.error(
              '[Settlement Provider] Could not record the settlement:',
              saveErr,
            );
          }
          toast.fail({
            title: 'Outcome unknown',
            message: `${getErrorMessage(err)} Settlement reference: ${err.settlementRef}. It is listed as "outcome unknown" until it is found on chain. Don't create it again.`,
            color: 'yellow',
          });
          throw err;
        }
        console.error('[Settlement Provider] Create failed:', err);
        toast.fail(settlementFailureNotice(err, 'Create failed'));
        throw err;
      } finally {
        for (const obj of libraryObjects) {
          try {
            obj.free();
          } catch (freeErr) {
            console.warn('[Settlement Provider] Could not free:', freeErr);
          }
        }
      }
    },
    [
      chainRecords,
      genesisHash,
      getAssetDetails,
      polkadotApi,
      refreshSettlements,
      selectedKey,
      bindSigner,
    ],
  );

  // ============================================================================
  // Settle instantly
  // ============================================================================

  /**
   * Checks the saved states of these accounts against the chain: the selected key's through the
   * asset context (its rows update), every other account's directly (it needs no keys; its rows
   * update when the user switches to it).
   */
  const checkPartyStates = useCallback(
    async (parties: { accountPublicKey: string; assetId: string }[]) => {
      if (!polkadotApi) return;
      const byAccount = new Map<string, Set<string>>();
      for (const p of parties) {
        const key = normalizeHexKey(p.accountPublicKey);
        byAccount.set(key, (byAccount.get(key) ?? new Set()).add(p.assetId));
      }
      const selected = selectedKey
        ? normalizeHexKey(selectedKey.publicKey)
        : null;
      await Promise.all(
        [...byAccount].map(async ([account, assetIds]) => {
          try {
            if (account === selected) {
              await checkStateHealth([...assetIds]);
            } else {
              await resolveAccountStates({
                polkadotApi,
                accountPublicKey: account,
                assetIds: [...assetIds],
              });
            }
          } catch (err) {
            console.warn('[Settlement Provider] State check failed:', err);
          }
        }),
      );
    },
    [checkStateHealth, polkadotApi, selectedKey],
  );

  const settleInstantly = useCallback(
    async (params: SettleInstantlyInput): Promise<SettleInstantlyOutput> => {
      if (!polkadotApi) throw new Error('Not connected to chain');
      if (!genesisHash) throw new Error('Not connected to chain');
      if (!selectedAccount) {
        throw new Error('Connect a wallet and select a signing account first.');
      }
      // Every proof is built for this account; the submitter refuses any other.
      const submitter = selectedAccount.address;

      const toast = startOperationToast({
        idPrefix: 'settlement-instant',
        title: 'Settling instantly',
        message: 'Checking each account’s saved state…',
      });

      const libraryObjects: { free(): void }[] = [];
      // Each local key's roles across all legs, for its own transfer list.
      const rolesByKey = new Map<string, Set<SettlementRole>>();
      const nameOf = (account: string) =>
        localKeys.find(
          (k) => normalizeHexKey(k.publicKey) === normalizeHexKey(account),
        )?.alias ?? account;
      const partiesOfLegs: { accountPublicKey: string; assetId: string }[] = [];

      const saveRecords = (outcomeUnknown: boolean, settlementId: string) => {
        for (const [publicKey, roles] of rolesByKey) {
          if (roles.size === 0) continue;
          try {
            const existing = getSettlement(
              settlementId,
              publicKey,
              genesisHash,
            );
            saveSettlement({
              version: 1,
              settlementId,
              accountPublicKey: publicKey,
              genesisHash,
              roles: Array.from(roles),
              createdAt: existing?.createdAt ?? Date.now(),
              ...(outcomeUnknown ? { outcomeUnknown: true } : {}),
            });
          } catch (saveErr) {
            console.error(
              '[Settlement Provider] Could not record the settlement:',
              saveErr,
            );
          }
        }
        refreshSettlements();
      };

      try {
        const serviceLegs: InstantSettlementLeg[] = [];
        for (const leg of params.legs) {
          // Fresh: the issuer can freeze the asset, rotate its keys or change its mediators.
          const {
            assetDetails,
            assetState,
            senderPublicKeys,
            receiverPublicKeys,
          } = await buildLegInput(leg, getAssetDetails, libraryObjects);
          serviceLegs.push({
            amount: leg.amount,
            senderPublicKeys,
            receiverPublicKeys,
            assetState,
            mediatorAccountKeys: assetDetails.mediators,
          });
          partiesOfLegs.push(
            {
              accountPublicKey: leg.sender.accountPublicKey,
              assetId: leg.assetId,
            },
            {
              accountPublicKey: leg.receiver.accountPublicKey,
              assetId: leg.assetId,
            },
          );
          for (const key of localKeys) {
            const roles = creatorRolesForLeg({
              senderEncryptionKey: leg.sender.encryptionPublicKey,
              receiverEncryptionKey: leg.receiver.encryptionPublicKey,
              assetMediators: assetDetails.mediators,
              assetAuditors: assetDetails.auditors,
              userPublicKey: key.publicKey,
              userEncryptionPublicKey: key.encryptionPublicKey,
            });
            if (roles.length === 0) continue;
            const set = rolesByKey.get(key.publicKey) ?? new Set();
            roles.forEach((r) => set.add(r));
            rolesByKey.set(key.publicKey, set);
          }
        }

        const result = await executeInstantSettlement({
          legs: serviceLegs,
          memo: params.memo,
          submitter,
          polkadotApi,
          // Keyless: the settlement proof, the paths and the bundle.
          dart: dartWorker.api(),
          withKeys: (account, operation) =>
            executeWithStoredKey({ publicKey: account, operation }),
          submitTransaction,
          preferFirst: dartWorker.unlockedAccount(),
          onProgress: (step) => {
            params.onStep?.(step);
            if (step.phase === 'submitting') {
              toast.progress('Waiting for the transaction to be finalized…');
            } else if (step.phase === 'unlocking') {
              toast.progress(
                `Building ${nameOf(step.accountPublicKey)}’s proofs (${step.index} of ${step.of})…`,
              );
            }
          },
        });

        saveRecords(false, result.settlementId);
        await refreshRegisteredAssets();
        const flagged = result.parties.filter((p) => p.status === 'flagged');
        if (flagged.length > 0) void checkPartyStates(flagged);

        toast.succeed({
          title: 'Transfer settled',
          message:
            'Created and settled in one transaction. Every party’s balance is updated.',
        });

        chainRecords?.remember(result.chainRecord, [
          { settlementId: result.settlementId },
        ]);
        return {
          settlementId: result.settlementId,
          txHash: result.txHash,
          blockNumber: result.blockNumber,
          memo: result.memo,
          legCount: result.legCount,
          chainRecord: result.chainRecord,
          proofBytes: result.proofBytes,
          proofCount: result.proofCount,
          submitter: result.submitter,
          parties: result.parties.map((p) => ({
            name: nameOf(p.accountPublicKey),
            accountPublicKey: p.accountPublicKey,
            assetId: p.assetId,
            legId: p.legId,
            role: p.role,
            balance: p.balance.toString(),
            status: p.status,
            nullifier: p.nullifier,
            ...(p.commitment !== undefined ? { commitment: p.commitment } : {}),
            ...(p.leafIndex !== undefined ? { leafIndex: p.leafIndex } : {}),
          })),
        };
      } catch (err) {
        if (isPasswordEntryCancelled(err)) {
          // Cancelled unlock: nothing was sent and no saved state changed.
          toast.cancel();
          throw err;
        }
        void refreshRegisteredAssets();
        if (err instanceof SettlementOutcomeUnknownError) {
          saveRecords(true, err.settlementRef);
          void checkPartyStates(partiesOfLegs);
          toast.fail({
            title: 'Outcome unknown',
            message: `${getErrorMessage(err)} Settlement reference: ${err.settlementRef}. It is listed as "outcome unknown" until it is found on chain. Don't create it again.`,
            color: 'yellow',
          });
          throw err;
        }
        if (err instanceof StateStaleError) {
          void checkPartyStates(partiesOfLegs);
        }
        // A party's state was spent by a transaction this page didn't make: check every
        // party once the block that spent it is finalized.
        resyncAfterNullifierUsed(
          polkadotApi,
          err instanceof InstantSettlementRefusedError
            ? refusalOf(err)
            : undefined,
          () => checkPartyStates(partiesOfLegs),
        );
        console.error('[Settlement Provider] Settle instantly failed:', err);
        toast.fail(settlementFailureNotice(err, 'Settlement failed'));
        throw err;
      } finally {
        for (const obj of libraryObjects) {
          try {
            obj.free();
          } catch (freeErr) {
            console.warn('[Settlement Provider] Could not free:', freeErr);
          }
        }
      }
    },
    [
      chainRecords,
      checkPartyStates,
      executeWithStoredKey,
      genesisHash,
      getAssetDetails,
      localKeys,
      polkadotApi,
      refreshRegisteredAssets,
      refreshSettlements,
      selectedAccount,
      submitTransaction,
    ],
  );

  // ============================================================================
  // Settlement drafts (proofs from other people)
  // ============================================================================

  const createDraft = useCallback(
    async (params: CreateDraftInput): Promise<CreateDraftOutput> => {
      if (!polkadotApi || !genesisHash) {
        throw new Error('Not connected to chain');
      }
      const submitter = params.submitter?.trim() || selectedAccount?.address;
      if (!submitter) {
        throw new Error(
          'Connect a wallet, or name the account that will submit.',
        );
      }
      const libraryObjects: { free(): void }[] = [];
      try {
        const legs: InstantSettlementLeg[] = [];
        for (const leg of params.legs) {
          // Fresh: the issuer can freeze the asset, rotate its keys or change its mediators.
          const {
            assetDetails,
            assetState,
            senderPublicKeys,
            receiverPublicKeys,
          } = await buildLegInput(leg, getAssetDetails, libraryObjects);
          legs.push({
            amount: leg.amount,
            senderPublicKeys,
            receiverPublicKeys,
            assetState,
            mediatorAccountKeys: assetDetails.mediators,
          });
        }
        params.onProgress?.(`Building the settlement proof for ${submitter}…`);
        const created = await createSettlementDraft({
          legs,
          memo: params.memo,
          submitter,
          genesisHash,
          polkadotApi,
          dart: dartWorker.api(),
          maxLegs:
            polkadotApi.consts.confidentialAssets.maxSettlementLegs.toNumber(),
        });
        const record: SettlementDraftRecord = {
          version: 1,
          draft: created.draft,
          ...(params.label ? { label: params.label } : {}),
          mediatorCounts: created.mediatorCounts,
          received: [],
          answers: [],
          savedAt: Date.now(),
        };
        let saved = true;
        try {
          saveDraftRecord(record);
        } catch (err) {
          if (!(err instanceof DraftStorageFullError)) throw err;
          saved = false;
        }
        return { record, expiresAtMs: created.expiresAtMs, saved };
      } finally {
        for (const obj of libraryObjects) {
          try {
            obj.free();
          } catch {
            // Already freed.
          }
        }
      }
    },
    [genesisHash, getAssetDetails, polkadotApi, selectedAccount],
  );

  /** Submits a draft's proofs or a bundle file, and settles what this browser holds. */
  const submitBundle = useCallback(
    async (params: {
      source: SubmitBundleParams['source'];
      settlementRef: string;
      submitter: string;
      genesis: string;
      missing?: string[];
      onStep?: (step: SubmitBundleStep) => void;
    }): Promise<SubmitDraftOutput> => {
      if (!polkadotApi || !genesisHash) {
        throw new Error('Not connected to chain');
      }
      if (params.genesis.toLowerCase() !== genesisHash.toLowerCase()) {
        throw new Error('This file is for another network.');
      }
      // Signed by the account selected now, or not at all (`bindSigner`).
      const submit = bindSigner();
      const selected = selectedAccount?.address;
      if (!selected) {
        throw new Error('Connect a wallet and select a signing account first.');
      }
      if (!sameAccount(selected, params.submitter)) {
        throw new SignerChangedError(params.submitter, selected);
      }
      const ref = params.settlementRef.toLowerCase();
      const localAccounts = localKeys.map((k) => normalizeHexKey(k.publicKey));
      const nameOf = (account: string) =>
        localKeys.find(
          (k) => normalizeHexKey(k.publicKey) === normalizeHexKey(account),
        )?.alias ?? account;
      /** Every local record handed over for this transfer, for the state check. */
      const handedOverHere = () =>
        localAccounts.flatMap((account) =>
          listAccountAssetStates(account)
            .filter(
              (r) =>
                r.pendingTx?.handedOver?.settlementRef.toLowerCase() === ref,
            )
            .map((r) => ({
              accountPublicKey: account,
              assetId: r.assetId,
              role: (r.pendingTx?.kind === 'InstantSenderAffirmation'
                ? 'sender'
                : 'receiver') as PartyRole,
            })),
        );
      const markDraft = (submitted: SettlementDraftRecord['submitted']) => {
        const existing = getDraftRecord(genesisHash, ref);
        if (!existing) return;
        try {
          saveDraftRecord({ ...existing, submitted });
        } catch (err) {
          console.warn(
            '[Settlement Provider] Could not update the draft:',
            err,
          );
        }
      };
      const ours = handedOverHere();

      try {
        const result = await submitInstantSettlementBundle({
          source: params.source,
          settlementRef: ref,
          submitter: params.submitter,
          polkadotApi,
          dart: dartWorker.api(),
          submitTransaction: submit,
          localAccounts,
          ...(params.missing ? { missing: params.missing } : {}),
          onProgress: params.onStep,
        });
        markDraft({ txHash: result.txHash, blockNumber: result.blockNumber });
        // Each local key with a role keeps the transfer in its list.
        for (const party of [
          ...result.localParties,
          ...ours.filter(
            (o) =>
              !result.localParties.some(
                (p) =>
                  p.accountPublicKey === o.accountPublicKey &&
                  p.assetId === o.assetId,
              ),
          ),
        ]) {
          const role: SettlementRole = party.role;
          try {
            const existing = getSettlement(
              result.settlementId,
              party.accountPublicKey,
              genesisHash,
            );
            saveSettlement({
              version: 1,
              settlementId: result.settlementId,
              accountPublicKey: party.accountPublicKey,
              genesisHash,
              roles:
                mergeRoles(existing?.roles ?? [], [role]) ??
                existing?.roles ??
                [],
              createdAt: existing?.createdAt ?? Date.now(),
            });
          } catch (saveErr) {
            console.error(
              '[Settlement Provider] Could not record the settlement:',
              saveErr,
            );
          }
        }
        refreshSettlements();
        await refreshRegisteredAssets();
        const unsettled = handedOverHere();
        if (unsettled.length > 0) void checkPartyStates(unsettled);
        chainRecords?.remember(result.chainRecord, [
          { settlementId: result.settlementId },
        ]);
        return {
          settlementId: result.settlementId,
          txHash: result.txHash,
          blockNumber: result.blockNumber,
          chainRecord: result.chainRecord,
          proofBytes: result.proofBytes,
          proofCount: result.proofCount,
          submitter: result.submitter,
          localParties: result.localParties.map((p) => {
            const balance = readStoredState(p.record).balance;
            return {
              name: nameOf(p.accountPublicKey),
              accountPublicKey: p.accountPublicKey,
              assetId: p.assetId,
              legId: p.legId,
              role: p.role,
              status: p.status,
              ...(balance !== undefined ? { balance: balance.toString() } : {}),
            };
          }),
        };
      } catch (err) {
        if (err instanceof SettlementOutcomeUnknownError) {
          markDraft({ outcomeUnknown: true });
          if (ours.length > 0) void checkPartyStates(ours);
        }
        if (
          err instanceof InstantSettlementRefusedError &&
          isNullifierUsedRefusal(refusalOf(err)) &&
          ours.length > 0
        ) {
          void checkPartyStates(ours);
        }
        throw err;
      }
    },
    [
      bindSigner,
      chainRecords,
      checkPartyStates,
      genesisHash,
      localKeys,
      polkadotApi,
      refreshRegisteredAssets,
      refreshSettlements,
      selectedAccount,
    ],
  );

  const submitDraft = useCallback(
    (params: {
      record: SettlementDraftRecord;
      missing?: string[];
      onStep?: (step: SubmitBundleStep) => void;
    }) =>
      submitBundle({
        source: {
          settlementProofHex: params.record.draft.settlementProof,
          proofs: params.record.received,
        },
        settlementRef: params.record.draft.settlementRef,
        submitter: params.record.draft.submitter,
        genesis: params.record.draft.genesisHash,
        ...(params.missing ? { missing: params.missing } : {}),
        ...(params.onStep ? { onStep: params.onStep } : {}),
      }),
    [submitBundle],
  );

  const submitBundleFile = useCallback(
    (params: {
      bundle: SettlementBundleV1;
      onStep?: (step: SubmitBundleStep) => void;
    }) =>
      submitBundle({
        source: { bundleHex: params.bundle.proof },
        settlementRef: params.bundle.settlementRef,
        submitter: params.bundle.submitter,
        genesis: params.bundle.genesisHash,
        ...(params.onStep ? { onStep: params.onStep } : {}),
      }),
    [submitBundle],
  );

  const withdrawHandedOver = useCallback(
    async (params: { accountPublicKey: string; assetId: string }) => {
      const record = await withdrawHandedOverProof(params);
      await refreshRegisteredAssets();
      return record;
    },
    [refreshRegisteredAssets],
  );

  // ============================================================================
  // Decrypt Settlement
  // ============================================================================

  const decryptSettlement = useCallback(
    async (params: {
      settlementId: string;
      legId: number;
      refreshBounds?: boolean;
      atOperationEnd?: () => void;
    }) => {
      if (!polkadotApi) throw new Error('Not connected to chain');

      const toast = startOperationToast({
        idPrefix: 'settlement-decrypt',
        title: 'Decrypting transfer',
        message: 'Retrieving encrypted leg data...',
      });

      // Small delay to allow toast to render before heavy computation
      await new Promise((resolve) => setTimeout(resolve, 100));
      try {
        // A retry re-reads the bounds (e.g. after a mint raised the supply).
        let refresh = params.refreshBounds ?? false;
        const result = await executeWithKey({
          operation: async (dart) => {
            try {
              return await decryptSettlementService({
                settlementId: params.settlementId,
                legId: params.legId,
                polkadotApi,
                dart,
                resolveBounds: () => {
                  const bounds = getDecryptBounds(refresh);
                  refresh = false;
                  return bounds;
                },
              });
            } finally {
              params.atOperationEnd?.();
            }
          },
        });

        const roles = result.leg.roles;
        recordRoles(params.settlementId, roles);

        toast.succeed({
          title: 'Transfer decrypted',
          message: `Retrieved encrypted data for leg ${result.leg.legId}`,
        });

        return { ...result, roles };
      } catch (err) {
        if (isPasswordEntryCancelled(err)) {
          // Cancelled unlock: close the progress toast instead of showing a failure.
          toast.cancel();
          throw err;
        }
        if (err instanceof NotInvolvedInLegError) {
          toast.fail({
            title: 'Not involved',
            message:
              'You are not a party, mediator or auditor of this leg, so it is unreadable to you.',
            color: 'gray',
            autoClose: 5000,
          });
          throw err;
        }
        console.error('[Settlement Provider] Decrypt failed:', err);
        toast.fail({
          title: 'Decrypt failed',
          message: getErrorMessage(err),
          color: 'red',
        });
        throw err;
      }
    },
    [executeWithKey, getDecryptBounds, polkadotApi, recordRoles],
  );

  // ============================================================================
  // Actions that spend the account's state
  // ============================================================================

  const runStateAction = useCallback(
    async (kind: LegStateProofKind, params: LegActionParams): Promise<void> => {
      // Signed by the account selected now, or not at all (`bindSigner`).
      const submit = bindSigner();
      if (!polkadotApi) throw new Error('Not connected to chain');
      const action = STATE_ACTIONS[kind];

      const toast = startOperationToast({
        idPrefix: action.id,
        title: action.title,
        message: 'Starting...',
        silent: params.suppressNotifications === true,
      });

      try {
        await executeWithKey({
          operation: async (dart) => {
            if (!selectedKey) throw new Error('No active key found');

            const record = getAccountAssetState(
              selectedKey.publicKey,
              params.assetId,
            );
            if (!record) {
              throw new Error(
                'Account asset state not found. Please register for this asset first.',
              );
            }

            // The service persists the settled state itself (`submitWithPendingState`).
            const result = await action.run({
              settlementId: params.settlementId,
              legId: params.legId,
              assetId: params.assetId,
              amount: params.amount,
              record,
              polkadotApi,
              dart,
              submitTransaction: submit,
              onBuildingProof: () => {
                params.onProgress?.('Building proof...');
                toast.progress('Generating zero-knowledge proof...');
              },
              onSubmitting: () => {
                params.onProgress?.('Submitting...');
                toast.progress('Broadcasting transaction...');
              },
            });
            chainRecords?.remember(result.chainRecord, [
              { settlementId: params.settlementId, legId: params.legId },
            ]);
          },
        });

        // Refresh asset balances
        await refreshRegisteredAssets();

        toast.succeed({
          title: action.successTitle,
          message: action.successMessage,
        });

        params.onProgress?.('Complete');
      } catch (err) {
        if (isPasswordEntryCancelled(err)) {
          // Cancelled unlock: close the progress toast instead of showing a failure.
          toast.cancel();
          throw err;
        }
        console.error(`[Settlement Provider] ${action.failureTitle}:`, err);
        // A refused or unknown outcome changed the saved state (discarded, or flagged as
        // pending): reload the asset rows so they show it, and check an unknown or stale state
        // against the chain.
        void refreshRegisteredAssets();
        if (
          err instanceof TransactionOutcomeUnknownError ||
          err instanceof StateStaleError
        ) {
          void checkStateHealth([params.assetId]);
        }
        // The state was spent by a transaction this page didn't make: check it once the
        // block that spent it is finalized.
        resyncAfterNullifierUsed(
          polkadotApi,
          err instanceof LegProofRefusedError ? refusalOf(err) : undefined,
          () => checkStateHealth([params.assetId]),
        );
        toast.fail(settlementFailureNotice(err, action.failureTitle));
        throw err;
      }
    },
    [
      chainRecords,
      executeWithKey,
      polkadotApi,
      refreshRegisteredAssets,
      checkStateHealth,
      selectedKey,
      bindSigner,
    ],
  );

  const affirmAsSender = useCallback(
    (params: LegActionParams) => runStateAction('senderAffirmation', params),
    [runStateAction],
  );
  const affirmAsReceiver = useCallback(
    (params: LegActionParams) => runStateAction('receiverAffirmation', params),
    [runStateAction],
  );
  const claimAssets = useCallback(
    (params: LegActionParams) => runStateAction('receiverClaim', params),
    [runStateAction],
  );
  const updateSenderCounter = useCallback(
    (params: LegActionParams) => runStateAction('senderCounterUpdate', params),
    [runStateAction],
  );
  const revertSenderAffirmation = useCallback(
    (params: LegActionParams) =>
      runStateAction('senderRevertAffirmation', params),
    [runStateAction],
  );
  const revertReceiverAffirmation = useCallback(
    (params: LegActionParams) =>
      runStateAction('receiverRevertAffirmation', params),
    [runStateAction],
  );
  const affirmAndSettleAsSender = useCallback(
    (params: LegActionParams) =>
      runStateAction('instantSenderAffirmation', params),
    [runStateAction],
  );
  const affirmAndSettleAsReceiver = useCallback(
    (params: LegActionParams) =>
      runStateAction('instantReceiverAffirmation', params),
    [runStateAction],
  );

  // ============================================================================
  // Affirm as Mediator (spends no account state)
  // ============================================================================

  const affirmAsMediator = useCallback(
    async (params: MediatorActionParams): Promise<void> => {
      // Signed by the account selected now, or not at all (`bindSigner`).
      const submit = bindSigner();
      if (!polkadotApi) throw new Error('Not connected to chain');

      const isRejection = params.accept === false;
      const actionName = isRejection ? 'Rejecting' : 'Affirming';
      const actionPast = isRejection ? 'Rejected' : 'Affirmed';
      const actionNoun = isRejection ? 'rejection' : 'affirmation';

      const toast = startOperationToast({
        idPrefix: 'settlement-affirm-mediator',
        title: `${actionName} as mediator`,
        message: 'Starting...',
        silent: params.suppressNotifications === true,
      });

      try {
        // Throws on a refusal (with the chain error's copy) and on an unknown outcome.
        await executeWithKey({
          operation: async (dart) => {
            const result = await affirmSettlementMediator({
              settlementId: params.settlementId,
              legId: params.legId,
              assetId: params.assetId,
              amount: params.amount,
              accept: params.accept,
              polkadotApi,
              dart,
              submitTransaction: submit,
              onBuildingProof: () => {
                params.onProgress?.('Building proof...');
                toast.progress('Generating zero-knowledge proof...');
              },
              onSubmitting: () => {
                params.onProgress?.('Submitting...');
                toast.progress('Broadcasting transaction...');
              },
            });
            chainRecords?.remember(result.chainRecord, [
              { settlementId: params.settlementId, legId: params.legId },
            ]);
          },
        });

        toast.succeed({
          title: `Mediator ${actionNoun} complete`,
          message: `Transfer ${actionPast.toLowerCase()} successfully`,
        });

        params.onProgress?.('Complete');
      } catch (err) {
        if (isPasswordEntryCancelled(err)) {
          // Cancelled unlock: close the progress toast instead of showing a failure.
          toast.cancel();
          throw err;
        }
        console.error(
          `[Settlement Provider] Mediator ${actionName.toLowerCase()} failed:`,
          err,
        );
        toast.fail(
          settlementFailureNotice(err, `Mediator ${actionNoun} failed`),
        );
        throw err;
      }
    },
    [chainRecords, polkadotApi, bindSigner, executeWithKey],
  );

  // ============================================================================
  // Query Settlement Status
  // ============================================================================

  const querySettlementStatus = useCallback(
    async (settlementId: string) => {
      if (!polkadotApi) throw new Error('Not connected to chain');

      // settlementId is the hex of the 32-byte SettlementRef
      const status = await readSettlementStatus({
        polkadotApi,
        settlementRef: settlementId,
      });
      if (status === 'absent') {
        throw new Error('Settlement not found on chain');
      }

      // The settlement exists: clear an "outcome unknown" flag left by its creation.
      if (selectedKey && genesisHash) {
        const record = getSettlement(
          settlementId,
          selectedKey.publicKey,
          genesisHash,
        );
        if (record?.outcomeUnknown) {
          saveSettlement({ ...record, outcomeUnknown: undefined });
          refreshSettlements();
        }
      }

      // Query pending affirmations and finalizations
      const [pendingAffirmations, pendingFinalizations] = await Promise.all([
        polkadotApi.query.confidentialAssets.settlementPendingAffirmations(
          settlementId,
        ),
        polkadotApi.query.confidentialAssets.settlementPendingFinalizations(
          settlementId,
        ),
      ]);

      return {
        status,
        pendingAffirmations: pendingAffirmations.toNumber(),
        pendingFinalizations: pendingFinalizations.toNumber(),
      };
    },
    [genesisHash, polkadotApi, refreshSettlements, selectedKey],
  );

  // ============================================================================
  // Query Settlement Details (with legs and affirmations)
  // ============================================================================

  const querySettlementDetails = useCallback(
    async (settlementId: string): Promise<SettlementDetailsChainData> => {
      if (!polkadotApi) throw new Error('Not connected to chain');

      // Query settlement status
      const status = await querySettlementStatus(settlementId);

      // Query settlement memo (optional)
      const memoOption =
        await polkadotApi.query.confidentialAssets.settlementMemo(settlementId);
      const memo = memoOption.isSome ? memoOption.unwrap().toUtf8() : undefined;

      // Query all settlement legs, with their encrypted bytes
      const legEntries =
        await polkadotApi.query.confidentialAssets.settlementLegs.entries(
          settlementId,
        );

      const encryptedLegs = new Map<number, string>();
      for (const [key, value] of legEntries) {
        if (value.isSome) {
          encryptedLegs.set(key.args[1].toNumber(), value.unwrap().toHex());
        }
      }

      const legIds = legEntries
        .map(([key]) => key.args[1].toNumber())
        .sort((a, b) => a - b);

      // Query affirmation status for all legs in parallel
      const legAffirmations = new Map<number, LegAffirmationStatus>();

      const affirmationPromises = legIds.map(async (legId) => {
        const affirmEntries =
          await polkadotApi.query.confidentialAssets.legAffirmationStatus.entries(
            settlementId,
            legId,
          );

        const affirmStatus: LegAffirmationStatus = {
          sender: 'Pending',
          receiver: 'Pending',
          mediators: new Map(),
        };

        for (const [key, value] of affirmEntries) {
          const party = key.args[2];

          if (value.isSome) {
            const statusValue = value.unwrap().toString() as LegStatus;

            if (party.isSender) {
              affirmStatus.sender = statusValue;
            } else if (party.isReceiver) {
              affirmStatus.receiver = statusValue;
            } else if (party.isMediator) {
              const mediatorIndex = party.asMediator.toNumber();
              affirmStatus.mediators.set(mediatorIndex, statusValue);
            }
          }
        }

        return { legId, affirmStatus };
      });

      const affirmationResults = await Promise.all(affirmationPromises);
      affirmationResults.forEach(({ legId, affirmStatus }) => {
        legAffirmations.set(legId, affirmStatus);
      });

      return {
        settlementId,
        status: status.status,
        pendingAffirmations: status.pendingAffirmations,
        pendingFinalizations: status.pendingFinalizations,
        legIds,
        legAffirmations,
        encryptedLegs,
        memo,
      };
    },
    [polkadotApi, querySettlementStatus],
  );

  // ============================================================================
  // Decrypt All Legs (Batch)
  // ============================================================================

  const decryptAllLegs = useCallback(
    async (params: {
      settlementId: string;
      onLegDecrypted?: (result: DecryptedLegResult) => void;
      onProgress?: (step: string) => void;
    }): Promise<DecryptedLegResult[]> => {
      if (!polkadotApi) throw new Error('Not connected to chain');
      if (!selectedKey) throw new Error('No key selected');

      const toast = startOperationToast({
        idPrefix: 'settlement-decrypt-all',
        title: 'Decrypting transfer legs',
        message: 'Querying legs...',
      });

      try {
        const legIds = await querySettlementLegIds(
          polkadotApi,
          params.settlementId,
        );

        if (legIds.length === 0) {
          toast.succeed({
            title: 'No legs found',
            message:
              'No legs on chain. The chain removes legs when a settlement is finalized.',
            color: 'yellow',
          });
          return [];
        }

        params.onProgress?.(`Found ${legIds.length} legs`);
        toast.progress(`Decrypting ${legIds.length} legs...`);

        // One unlock for all legs. Legs are decrypted one by one, so a bad leg gives a
        // `failed` entry without hiding the others.
        let processed = 0;
        const results = await executeWithKey({
          operation: (dart) =>
            decryptSettlementLegs({
              settlementId: params.settlementId,
              legIds,
              polkadotApi,
              dart,
              resolveBounds: () => getDecryptBounds(),
              onLegDecrypted: (result) => {
                processed++;
                params.onLegDecrypted?.(result);
                params.onProgress?.(`Processed ${processed}/${legIds.length}`);
              },
            }),
        });

        // Save/update the settlement record with the roles the decryption found
        const roles = new Set<SettlementRole>();
        results.forEach((result) => {
          if (result.status === 'success') {
            result.roles.forEach((role) => roles.add(role));
          }
        });
        recordRoles(params.settlementId, roles);

        // A lock during the batch stops it: fewer results than legs, and the reason shown.
        const summary = decryptSummary(legIds.length, results);
        toast.succeed({
          ...summary,
          autoClose: summary.color === 'green' ? 5000 : 10000,
        });

        params.onProgress?.('Complete');

        return results;
      } catch (err) {
        if (isPasswordEntryCancelled(err)) {
          // Cancelled unlock: close the progress toast instead of showing a failure.
          toast.cancel();
          throw err;
        }
        console.error('[Settlement Provider] Batch decrypt failed:', err);
        toast.fail({
          title: 'Decryption failed',
          message: getErrorMessage(err),
          color: 'red',
        });
        throw err;
      }
    },
    [executeWithKey, getDecryptBounds, polkadotApi, recordRoles, selectedKey],
  );

  // ============================================================================
  // Context Value
  // ============================================================================

  const value = {
    settlements,
    createSettlement,
    settleInstantly,
    createDraft,
    submitDraft,
    submitBundleFile,
    withdrawHandedOver,
    decryptSettlement,
    decryptAllLegs,
    querySettlementStatus,
    querySettlementDetails,
    affirmAsSender,
    affirmAsReceiver,
    affirmAsMediator,
    claimAssets,
    updateSenderCounter,
    revertSenderAffirmation,
    revertReceiverAffirmation,
    affirmAndSettleAsSender,
    affirmAndSettleAsReceiver,
    refreshSettlements,
    recordDiscoveredTransfers,
  };

  return (
    <SettlementContext.Provider value={value}>
      {children}
    </SettlementContext.Provider>
  );
}
