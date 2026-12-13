/**
 * Settlement drafts in this browser: the list, and a party's and a coordinator's actions on one
 * draft (open, check my part, build my proofs, add proofs, bundle, delete).
 *
 * The coordinator's create and submit live in the settlement provider (`createDraft`,
 * `submitDraft`, `submitBundleFile`): they sign or need the asset reads it does.
 */

import { useAsset } from '@/hooks/useAsset';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useKeyHolderBounds } from '@/hooks/useKeyHolderBounds';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useSettlement } from '@/hooks/useSettlement';
import { dartWorker } from '@/services/confidential/dartWorkerClient';
import type {
  AddProofResult,
  AnswerLiveness,
  BuiltDraftProofs,
  DraftLegRole,
  DraftProofEntry,
  OpenedDraft,
  SettlementBundleV1,
  SettlementDraftV1,
  SettlementProofsV1,
} from '@/services/confidential/settlement';
import {
  addProofsToDraft,
  buildDraftProofs,
  buildSettlementBundle,
  checkDraftAnswer,
  draftProgress,
  openSettlementDraft,
  readDraftRoles,
  removeProofFromDraft,
} from '@/services/confidential/settlement';
import { resolveAccountStates } from '@/services/confidential/stateHealth';
import { listAccountAssetStates } from '@/services/storage/assetStorage';
import type { SettlementDraftRecord } from '@/services/storage/draftStorage';
import {
  deleteDraftRecord,
  getDraftRecord,
  listDraftRecords,
  recordForOpen,
  saveDraftRecord,
} from '@/services/storage/draftStorage';
import {
  getSettlement,
  saveSettlement,
} from '@/services/storage/settlementStorage';
import type { AffirmRole } from '@/types/roles';
import type { SettlementRole } from '@/types/settlement';
import { normalizeHexKey } from '@/utils/hex';
import { useCallback, useEffect, useState } from 'react';

/** Saves a record; a full storage is reported, not thrown (the dialog keeps it in memory). */
function trySave(record: SettlementDraftRecord): { saved: boolean } {
  try {
    saveDraftRecord(record);
    return { saved: true };
  } catch (err) {
    console.warn('[Settlement drafts] Could not save the draft:', err);
    return { saved: false };
  }
}

export { openedRecord } from '@/services/storage/draftStorage';

export function useSettlementDraft() {
  const { polkadotApi, genesisHash } = usePolymesh();
  const { selectedKey, executeWithKey } = useConfidentialKey();
  const { refreshRegisteredAssets, checkStateHealth } = useAsset();
  const { refreshSettlements } = useSettlement();
  const { getBounds } = useKeyHolderBounds();

  const [drafts, setDrafts] = useState<SettlementDraftRecord[]>([]);
  const refreshDrafts = useCallback(() => {
    setDrafts(genesisHash ? listDraftRecords(genesisHash) : []);
  }, [genesisHash]);
  useEffect(() => {
    refreshDrafts();
  }, [refreshDrafts]);

  /**
   * The stored record of this draft; else the caller's in-memory one (not saved, e.g. storage
   * full); else a new one.
   */
  const recordOf = useCallback(
    (
      draft: SettlementDraftV1,
      inMemory?: SettlementDraftRecord | null,
    ): SettlementDraftRecord => recordForOpen(draft, inMemory),
    [],
  );

  const save = useCallback(
    (record: SettlementDraftRecord) => {
      const out = trySave(record);
      refreshDrafts();
      return out;
    },
    [refreshDrafts],
  );

  /**
   * After the chain shows the transfer: the state check for each key of this browser that
   * answered, and a transfer record for it.
   */
  const settleAnswers = useCallback(
    async (record: SettlementDraftRecord) => {
      if (!polkadotApi || !genesisHash) return;
      const ref = record.draft.settlementRef.toLowerCase();
      const selected = selectedKey
        ? normalizeHexKey(selectedKey.publicKey)
        : null;
      for (const answer of record.answers) {
        const account = normalizeHexKey(answer.accountPublicKey);
        const roles = [
          ...new Set(answer.proofs.map((p) => p.role as SettlementRole)),
        ];
        try {
          const existing = getSettlement(ref, account, genesisHash);
          saveSettlement({
            version: 1,
            settlementId: ref,
            accountPublicKey: account,
            genesisHash,
            roles: [...new Set([...(existing?.roles ?? []), ...roles])],
            createdAt: existing?.createdAt ?? Date.now(),
          });
        } catch (err) {
          console.warn(
            '[Settlement drafts] Could not record the transfer:',
            err,
          );
        }
        const assetIds = listAccountAssetStates(account)
          .filter(
            (r) => r.pendingTx?.handedOver?.settlementRef.toLowerCase() === ref,
          )
          .map((r) => r.assetId);
        if (assetIds.length === 0) continue;
        try {
          if (account === selected) await checkStateHealth(assetIds);
          else
            await resolveAccountStates({
              polkadotApi,
              accountPublicKey: account,
              assetIds,
            });
        } catch (err) {
          console.warn('[Settlement drafts] State check failed:', err);
        }
      }
      refreshSettlements();
      await refreshRegisteredAssets();
    },
    [
      checkStateHealth,
      genesisHash,
      polkadotApi,
      refreshRegisteredAssets,
      refreshSettlements,
      selectedKey,
    ],
  );

  /** Reads a draft (keyless), saves its record here, and settles answers if it is on chain. */
  const openDraft = useCallback(
    async (
      draft: SettlementDraftV1,
      /** The dialog's record, kept when nothing is stored (storage full at creation). */
      inMemory?: SettlementDraftRecord | null,
    ): Promise<{ opened: OpenedDraft; record: SettlementDraftRecord }> => {
      if (!polkadotApi || !genesisHash)
        throw new Error('Not connected to chain');
      const opened = await openSettlementDraft({
        draft,
        genesisHash,
        polkadotApi,
        dart: dartWorker.api(),
      });
      const record = recordOf(draft, inMemory);
      if (!getDraftRecord(draft.genesisHash, draft.settlementRef)) save(record);
      if (opened.onChain !== 'absent' && record.answers.length > 0) {
        void settleAnswers(record);
      }
      return { opened, record };
    },
    [genesisHash, polkadotApi, recordOf, save, settleAnswers],
  );

  /**
   * "Check my part": the selected key's legs in the draft (unlocks it). `lastStep` runs inside
   * the keyed operation with the legs read; its value is returned.
   */
  const checkMyPart = useCallback(
    <T>(
      opened: OpenedDraft,
      lastStep: (roles: DraftLegRole[]) => T,
    ): Promise<T> =>
      executeWithKey({
        operation: async (dart) =>
          lastStep(
            await readDraftRoles({
              opened,
              dart,
              resolveBounds: () => getBounds(false),
            }),
          ),
      }),
    [executeWithKey, getBounds],
  );

  /**
   * Builds the selected key's proofs and saves its states handed over. The answer is kept in
   * the record; a draft created here takes the proofs at once.
   */
  const buildMyProofs = useCallback(
    async (params: {
      opened: OpenedDraft;
      /** The dialog's record (kept whole when it could not be saved). */
      record?: SettlementDraftRecord | null;
      roles: DraftLegRole[];
      onProgress?: (step: { legId: number; role: AffirmRole }) => void;
    }): Promise<{
      built: BuiltDraftProofs;
      record: SettlementDraftRecord;
      addedHere: boolean;
      saved: boolean;
    }> => {
      if (!polkadotApi || !selectedKey) throw new Error('Select a key first.');
      const account = normalizeHexKey(selectedKey.publicKey);
      const built = await executeWithKey({
        operation: (dart) =>
          buildDraftProofs({
            opened: params.opened,
            roles: params.roles,
            accountPublicKey: account,
            polkadotApi,
            dart,
            ...(params.onProgress ? { onProgress: params.onProgress } : {}),
          }),
      });
      let record = recordOf(params.opened.draft, params.record);
      // A new answer replaces this key's earlier one, also in the proofs collected here.
      const earlier = record.answers.find(
        (a) => normalizeHexKey(a.accountPublicKey) === account,
      );
      record = {
        ...record,
        received: earlier
          ? record.received.filter(
              (e) => !earlier.proofs.some((p) => p.proof === e.proof),
            )
          : record.received,
        answers: [
          ...record.answers.filter(
            (a) => normalizeHexKey(a.accountPublicKey) !== account,
          ),
          {
            accountPublicKey: account,
            proofs: built.response.proofs,
            at: Date.now(),
          },
        ],
      };
      let addedHere = false;
      if (record.mediatorCounts) {
        const added = await addProofsToDraft({
          record,
          file: built.response,
          dart: dartWorker.api(),
        });
        record = added.record;
        addedHere = true;
      }
      const { saved } = save(record);
      await refreshRegisteredAssets();
      return { built, record, addedHere, saved };
    },
    [
      executeWithKey,
      polkadotApi,
      recordOf,
      refreshRegisteredAssets,
      save,
      selectedKey,
    ],
  );

  /**
   * Whether this key's stored answer is still live: its states still handed over for the
   * transfer with the same updates, after a check against the chain (`checkDraftAnswer`).
   */
  const checkAnswer = useCallback(
    async (record: SettlementDraftRecord): Promise<AnswerLiveness> => {
      if (!polkadotApi || !selectedKey) return { live: true };
      const account = normalizeHexKey(selectedKey.publicKey);
      const answer = record.answers.find(
        (a) => normalizeHexKey(a.accountPublicKey) === account,
      );
      if (!answer) return { live: true };
      const out = await checkDraftAnswer({
        settlementRef: record.draft.settlementRef,
        accountPublicKey: account,
        proofs: answer.proofs,
        dart: dartWorker.api(),
        resolve: (assetIds) =>
          resolveAccountStates({
            polkadotApi,
            accountPublicKey: account,
            assetIds,
          }),
      });
      await refreshRegisteredAssets();
      return out;
    },
    [polkadotApi, refreshRegisteredAssets, selectedKey],
  );

  /** The answer this key already built for the draft, if any. */
  const answerOf = useCallback(
    (record: SettlementDraftRecord): SettlementProofsV1 | null => {
      if (!selectedKey) return null;
      const account = normalizeHexKey(selectedKey.publicKey);
      const answer = record.answers.find(
        (a) => normalizeHexKey(a.accountPublicKey) === account,
      );
      if (!answer) return null;
      return {
        type: 'polymesh-confidential-settlement-proofs',
        version: 1,
        genesisHash: record.draft.genesisHash,
        settlementRef: record.draft.settlementRef,
        submitter: record.draft.submitter,
        proofs: answer.proofs,
      };
    },
    [selectedKey],
  );

  const addProofs = useCallback(
    async (
      record: SettlementDraftRecord,
      file: SettlementProofsV1,
    ): Promise<{
      record: SettlementDraftRecord;
      results: AddProofResult[];
      saved: boolean;
    }> => {
      const out = await addProofsToDraft({
        record,
        file,
        dart: dartWorker.api(),
      });
      const { saved } = save(out.record);
      return { ...out, saved };
    },
    [save],
  );

  const removeProof = useCallback(
    (record: SettlementDraftRecord, entry: DraftProofEntry) => {
      const next = removeProofFromDraft(record, entry);
      save(next);
      return next;
    },
    [save],
  );

  const buildBundle = useCallback(
    (record: SettlementDraftRecord): Promise<SettlementBundleV1> =>
      buildSettlementBundle({
        draft: record.draft,
        proofs: record.received,
        dart: dartWorker.api(),
        missing: draftProgress(record).missing,
      }),
    [],
  );

  const deleteDraft = useCallback(
    (record: SettlementDraftRecord) => {
      deleteDraftRecord(record.draft.genesisHash, record.draft.settlementRef);
      refreshDrafts();
    },
    [refreshDrafts],
  );

  /** True when a state of this browser is still handed over for the draft. */
  const hasHandedOver = useCallback((record: SettlementDraftRecord) => {
    const ref = record.draft.settlementRef.toLowerCase();
    return record.answers.some((a) =>
      listAccountAssetStates(normalizeHexKey(a.accountPublicKey)).some(
        (r) => r.pendingTx?.handedOver?.settlementRef.toLowerCase() === ref,
      ),
    );
  }, []);

  return {
    drafts,
    refreshDrafts,
    openDraft,
    checkMyPart,
    buildMyProofs,
    answerOf,
    checkAnswer,
    addProofs,
    removeProof,
    buildBundle,
    deleteDraft,
    hasHandedOver,
    settleAnswers,
    save,
  };
}
