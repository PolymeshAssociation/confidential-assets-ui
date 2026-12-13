/**
 * Asset Provider
 *
 * Manages confidential asset state and operations
 */

import {
  freezeNowText,
  keySetNowText,
  unknownOutcomeText,
} from '@/components/asset-admin/assetAdminView';
import { expiredLine, settledLine } from '@/components/settlement/draftCopy';
import { startOperationToast } from '@/context/operationToast';
import { useAssetFreezeStates } from '@/hooks/useAssetFreezeStates';
import { useChainRecordStore } from '@/hooks/useChainRecords';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useTransaction } from '@/hooks/useTransaction';
import {
  auditorKeysOf,
  decodeAssetKeys,
  queryAssetKeySet,
} from '@/services/confidential/assetKeys';
import { readAccountEncryptionKey } from '@/services/confidential/chainReads';
import type { ChainRecord } from '@/services/confidential/chainRecord';
import { createConfidentialAsset } from '@/services/confidential/createAsset';
import {
  canRegisterAgain,
  readStoredState,
} from '@/services/confidential/helpers';
import { mintConfidentialAsset } from '@/services/confidential/mintAsset';
import {
  StateAlreadySavedError,
  registerConfidentialAsset,
} from '@/services/confidential/registerAsset';
import type { SetAssetFrozenResult } from '@/services/confidential/setAssetFrozen';
import {
  queryAssetFreeze,
  setConfidentialAssetFrozen,
} from '@/services/confidential/setAssetFrozen';
import { rootExpiresAt } from '@/services/confidential/settlement/draftChain';
import { resyncAfterNullifierUsed } from '@/services/confidential/spendableState';
import {
  STALE_STATE_MESSAGE,
  StateStaleError,
} from '@/services/confidential/stateErrors';
import type {
  StateHealthReport,
  StateHealthView,
} from '@/services/confidential/stateHealth';
import { resolveAccountStates } from '@/services/confidential/stateHealth';
import {
  StateInUseError,
  isStateLocked,
} from '@/services/confidential/stateLock';
import type { UpdateAssetKeysResult } from '@/services/confidential/updateAssetKeys';
import { updateConfidentialAssetKeys } from '@/services/confidential/updateAssetKeys';
import {
  deleteAccountAssetState,
  getAccountAssetState,
  listAccountAssetStates,
} from '@/services/storage/assetStorage';
import { saveRegistrationLeaf } from '@/services/storage/registrationLeafStorage';
import { bindToSigner } from '@/services/transaction/expectedSigner';
import {
  TransactionOutcomeUnknownError,
  isTransactionError,
  refusedDispatchError,
} from '@/services/transaction/outcome';
import type {
  AssetDetails,
  AssetMetadata,
  HandedOverView,
} from '@/types/asset';
import { isPasswordEntryCancelled } from '@/utils/error';
import { decodeMetadata } from '@/utils/metadata';
import { shortenHex } from '@/utils/shortenHex';
import { formatAmount } from '@/utils/tokenAmount';
import { notifications } from '@mantine/notifications';
import type { PolymeshDartBpAssetAssetKeys } from '@polkadot/types/lookup';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AssetAdminAction } from './assetAdminRefusal';
import {
  AssetAdminOutcomeUnknownError,
  assetAdminFailure,
} from './assetAdminRefusal';
import { AssetContext } from './AssetContext';
import { assetFailureNotice } from './assetFailure';
import type {
  CreateAssetParams,
  MintAssetParams,
  MintAssetResult,
  RegisterAssetParams,
  SetAssetFrozenParams,
  UpdateAssetKeysParams,
} from './types';

export function AssetProvider({ children }: { children: ReactNode }) {
  const { polkadotApi, selectedAccount, accountIdentity, sdk, genesisHash } =
    usePolymesh();
  const { selectedKey, executeWithKey } = useConfidentialKey();
  const { bindSigner, submitTransaction } = useTransaction();
  // The session's public records of the transactions made here (display only).
  const chainRecords = useChainRecordStore();

  const [isLoadingOwnedAssets, setIsLoadingOwnedAssets] = useState(false);
  const [isLoadingRegisteredAssets, setIsLoadingRegisteredAssets] =
    useState(false);
  // The DID / confidential key whose asset lists are currently loaded. Until a list has
  // loaded for the current DID or key, its contents (and count) are not meaningful.
  const [ownedAssetsLoadedFor, setOwnedAssetsLoadedFor] = useState<
    string | null
  >(null);
  const [registeredAssetsLoadedFor, setRegisteredAssetsLoadedFor] = useState<
    string | null
  >(null);
  // Each load keeps its own error and clears it when it next succeeds, so a failure that
  // has since recovered (e.g. a dropped connection) doesn't stay on screen.
  const [ownedError, setOwnedError] = useState<string | null>(null);
  const [registeredError, setRegisteredError] = useState<string | null>(null);
  const error = registeredError ?? ownedError;

  // Single source of truth for asset details from chain - using ref to avoid re-renders
  const assetDetailsMapRef = useRef<Map<string, AssetDetails>>(new Map());

  // Asset IDs owned by current DID
  const [ownedAssetIds, setOwnedAssetIds] = useState<string[]>([]);

  // Balances for assets registered to selected confidential account
  const [registeredAssetBalances, setRegisteredAssetBalances] = useState<
    Map<string, string>
  >(new Map());

  const [ownedAssets, setOwnedAssets] = useState<AssetDetails[]>([]);
  const [registeredAssets, setRegisteredAssets] = useState<AssetDetails[]>([]);

  // Fetch asset details from chain and update the map
  // Set forceRefresh=true to skip cache check (e.g., after minting to get updated totalSupply)
  const fetchAssetDetails = useCallback(
    async (
      assetId: string,
      forceRefresh = false,
    ): Promise<AssetDetails | null> => {
      if (!polkadotApi) return null;

      // Return cached if available and not force refresh
      if (!forceRefresh && assetDetailsMapRef.current.has(assetId)) {
        return assetDetailsMapRef.current.get(assetId)!;
      }

      try {
        // Query all asset details in parallel
        const [
          details,
          nameOption,
          symbolOption,
          decimalsOption,
          keysOption,
          frozenOption,
        ] = await Promise.all([
          polkadotApi.query.confidentialAssets.details(assetId),
          polkadotApi.query.confidentialAssets.names(assetId),
          polkadotApi.query.confidentialAssets.symbols(assetId),
          polkadotApi.query.confidentialAssets.decimals(assetId),
          polkadotApi.query.confidentialAssets.keys(assetId),
          // A failed frozen lookup must not hide the asset: `frozen` is false and `frozenBy`
          // undefined (unknown). A transfer proof still can't be built on a frozen asset leaf.
          polkadotApi.query.confidentialAssets
            .assetFrozen(assetId)
            .catch((err: unknown) => {
              console.warn(
                '[Asset Provider] Could not query frozen state for asset',
                assetId,
                err,
              );
              return null;
            }),
        ]);

        if (details.isSome) {
          const assetDetail = details.unwrap();
          const totalSupply = assetDetail.totalSupply.toString();
          const ownerDid = assetDetail.ownerDid.toString();
          const dataBytes = assetDetail.data;

          // Extract name, symbol, and decimals from separate storage queries
          const name = nameOption.isSome ? nameOption.unwrap().toString() : '';
          const symbol = symbolOption.isSome
            ? symbolOption.unwrap().toString()
            : '';
          const decimals = decimalsOption.isSome
            ? decimalsOption.unwrap().toNumber()
            : 0;

          // Extract mediators and auditors as hex strings (used for role checking)
          const mediators: string[] = [];
          const auditors: string[] = [];
          let assetKeysRaw: PolymeshDartBpAssetAssetKeys | undefined;
          const keys = decodeAssetKeys(keysOption);
          if (keys) {
            assetKeysRaw = keysOption.unwrap();
            mediators.push(...keys.mediators);

            // `encKeys` holds auditor and mediator encryption keys together. Remove each
            // mediator account's own encryption key to leave the auditors.
            const mediatorEncKeys = await Promise.all(
              keys.mediators.map((account) =>
                readAccountEncryptionKey(polkadotApi, account),
              ),
            );
            auditors.push(...auditorKeysOf(keys.encKeys, mediatorEncKeys));
          }

          // Try to decode metadata from chain data
          let metadata: AssetMetadata | undefined;
          if (dataBytes && dataBytes.length > 0) {
            try {
              const dataStr = new TextDecoder().decode(dataBytes);
              metadata = decodeMetadata(dataStr);
            } catch (err) {
              console.error(
                '[Asset Provider] Could not parse metadata for asset',
                assetId,
                err,
              );
            }
          }

          // Update the asset details map
          const assetDetails: AssetDetails = {
            assetId,
            name,
            symbol,
            decimals,
            totalSupply,
            ownerDid,
            metadata,
            mediators,
            auditors,
            assetKeysRaw,
            frozen: frozenOption?.isSome ?? false,
            frozenBy:
              frozenOption === null
                ? undefined
                : frozenOption.isSome
                  ? frozenOption.unwrap().type
                  : null,
            fetchedAt: Date.now(),
          };

          // Update cache directly via ref
          assetDetailsMapRef.current.set(assetId, assetDetails);

          return assetDetails;
        } else {
          return null;
        }
      } catch (err) {
        console.error(
          '[Asset Provider] Failed to fetch asset details for',
          assetId,
          err,
        );
        return null;
      }
    },
    [polkadotApi],
  );

  // Public method to get asset details (fetches if not cached)
  const getAssetDetails = useCallback(
    async (
      assetId: string,
      forceRefresh = false,
    ): Promise<AssetDetails | null> => {
      return fetchAssetDetails(assetId, forceRefresh);
    },
    [fetchAssetDetails],
  );

  const ensureAssetDetails = useCallback(
    async (assetIds: readonly string[]): Promise<void> => {
      await Promise.all(
        [...new Set(assetIds)]
          .filter((id) => !assetDetailsMapRef.current.has(id))
          .map((id) => fetchAssetDetails(id).catch(() => null)),
      );
    },
    [fetchAssetDetails],
  );

  // Load owned assets - query chain for asset IDs owned by current DID
  const refreshOwnedAssets = useCallback(async () => {
    if (!polkadotApi || !sdk || !accountIdentity) {
      setOwnedAssetIds([]);
      setOwnedAssets([]);
      return;
    }

    try {
      setIsLoadingOwnedAssets(true);

      // Query assets owned by this DID
      const ownedAssetsKeys =
        await polkadotApi.query.confidentialAssets.ownerAssets.keys(
          accountIdentity,
        );
      const assetIds = ownedAssetsKeys.map(({ args: [, id] }) => id.toString());

      // Update owned asset IDs
      setOwnedAssetIds(assetIds);

      // Fetch details for each asset (will skip if already cached)
      for (const assetId of assetIds) {
        await fetchAssetDetails(assetId);
      }

      // Compute owned assets array from fetched details
      const owned = assetIds
        .map((id) => assetDetailsMapRef.current.get(id))
        .filter((details): details is AssetDetails => details !== undefined);
      setOwnedAssets(owned);
      setOwnedAssetsLoadedFor(accountIdentity);
      setOwnedError(null);
    } catch (err) {
      console.error('[Asset Provider] Failed to refresh owned assets:', err);
      setOwnedError(
        err instanceof Error ? err.message : 'Failed to load owned assets',
      );
    } finally {
      setIsLoadingOwnedAssets(false);
    }
  }, [polkadotApi, sdk, accountIdentity, fetchAssetDetails]);

  // Load registered assets - query chain for registered assets and their balances
  const refreshRegisteredAssets = useCallback(async () => {
    if (!polkadotApi || !selectedKey) {
      setRegisteredAssetBalances(new Map());
      return;
    }

    try {
      setIsLoadingRegisteredAssets(true);

      // Query assets registered to this confidential account
      const entries =
        await polkadotApi.query.confidentialAssets.accountAssetRegistrations.entries(
          selectedKey.publicKey,
        );

      const balances = new Map<string, string>();
      const registered: AssetDetails[] = [];
      const seen = new Set<string>();

      const addRow = async (assetId: string) => {
        if (seen.has(assetId)) return;
        seen.add(assetId);

        // Fetch asset details (will skip if already cached)
        const details = await fetchAssetDetails(assetId);
        if (!details) return;

        // Balance from the stored state. A state that doesn't decode keeps its row, with
        // its status and no balance (never a placeholder 0).
        const record = getAccountAssetState(selectedKey.publicKey, assetId);
        const info = readStoredState(record);
        if (info.status === 'unsupported' || info.status === 'unreadable') {
          console.warn(
            '[Asset Provider] Could not decode account state for',
            assetId,
            info.error,
          );
        }
        const balance = info.balance?.toString();
        if (balance !== undefined) balances.set(assetId, balance);
        // A proof handed over for someone else's bundle: until when it can land.
        let handedOver: HandedOverView | undefined;
        const given = record?.pendingUnknown
          ? record.pendingTx?.handedOver
          : undefined;
        if (given && record?.pendingTx) {
          let expiresAtMs: string | null = null;
          const rootBlock = record.pendingTx.rootBlock;
          try {
            if (rootBlock !== null && rootBlock !== undefined) {
              const at = await rootExpiresAt({
                polkadotApi,
                tree: 'account',
                rootBlock,
              });
              expiresAtMs = at === null ? null : at.toString();
            }
          } catch (err) {
            console.warn('[Asset Provider] Proof expiry read failed:', err);
          }
          handedOver = { ...given, expiresAtMs };
        }
        registered.push({
          ...(handedOver ? { handedOver } : {}),
          ...details,
          balance,
          stateStatus: info.status,
          canRegisterAgain: canRegisterAgain(record),
          ...(info.nullifier
            ? {
                stateHashes: {
                  nullifier: info.nullifier,
                  commitment: info.commitment,
                  pendingCommitment: info.pendingCommitment,
                },
              }
            : {}),
        });
      };

      for (const [key] of entries) {
        await addRow(key.args[1].toString());
      }
      // A registration whose outcome is unknown may not be on chain (yet): still show it.
      for (const record of listAccountAssetStates(selectedKey.publicKey)) {
        if (record.pendingUnknown) await addRow(record.assetId);
      }

      setRegisteredAssetBalances(balances);
      setRegisteredAssets(registered);
      setRegisteredAssetsLoadedFor(selectedKey.publicKey);
      setRegisteredError(null);
    } catch (err) {
      console.error(
        '[Asset Provider] Failed to refresh registered assets:',
        err,
      );
      setRegisteredError(
        err instanceof Error ? err.message : 'Failed to load registered assets',
      );
    } finally {
      setIsLoadingRegisteredAssets(false);
    }
  }, [polkadotApi, selectedKey, fetchAssetDetails]);

  // Refresh owned assets when selected account identity changes
  useEffect(() => {
    if (polkadotApi && sdk) {
      refreshOwnedAssets();
    }
  }, [polkadotApi, sdk, refreshOwnedAssets]);

  // ==========================================================================
  // State health
  // ==========================================================================

  // Views and in-flight checks are kept by public key, so a check that ends after a key switch
  // never shows, or clears "checking", under the newly selected key.
  const [healthByKey, setHealthByKey] = useState<
    ReadonlyMap<string, ReadonlyMap<string, StateHealthView>>
  >(new Map());
  const [checkingByKey, setCheckingByKey] = useState<
    ReadonlyMap<string, ReadonlySet<string>>
  >(new Map());
  // Bumped after every check, so the polling effect re-arms even when nothing changed.
  const [healthRound, setHealthRound] = useState(0);
  const selectedPublicKey = selectedKey?.publicKey ?? null;
  const stateHealth =
    (selectedPublicKey && healthByKey.get(selectedPublicKey)) || NO_HEALTH;
  const checkingStateHealth =
    (selectedPublicKey && checkingByKey.get(selectedPublicKey)) || NO_IDS;
  const selectedPublicKeyRef = useRef(selectedPublicKey);
  // Failed checks in a row, by asset ID (for the polling back-off).
  const failedChecksRef = useRef(new Map<string, number>());
  // The rows as last loaded, to tell whether a check found something they don't show yet.
  const registeredAssetsRef = useRef(registeredAssets);
  useEffect(() => {
    registeredAssetsRef.current = registeredAssets;
  }, [registeredAssets]);
  useEffect(() => {
    selectedPublicKeyRef.current = selectedPublicKey;
    // Only the selected key's views are kept.
    setHealthByKey(new Map());
    failedChecksRef.current = new Map();
  }, [selectedPublicKey]);

  const checkStateHealth = useCallback(
    async (assetIds?: string[]): Promise<void> => {
      if (!polkadotApi || !selectedKey) return;
      const publicKey = selectedKey.publicKey;
      const ids =
        assetIds ?? listAccountAssetStates(publicKey).map((r) => r.assetId);
      if (ids.length === 0) return;
      setCheckingByKey((prev) =>
        withKey(
          prev,
          publicKey,
          new Set([...(prev.get(publicKey) ?? []), ...ids]),
        ),
      );
      // Handed over before the check: a settled or expired proof gets its own line.
      const givenBefore = new Map(
        listAccountAssetStates(publicKey).flatMap((r) =>
          r.pendingUnknown && r.pendingTx?.handedOver
            ? [[r.assetId, r.pendingTx.handedOver] as const]
            : [],
        ),
      );
      try {
        const reports = await resolveAccountStates({
          polkadotApi,
          accountPublicKey: publicKey,
          assetIds: ids,
        });
        if (selectedPublicKeyRef.current !== publicKey) return;

        for (const report of reports) {
          const failures = failedChecksRef.current;
          if (report.status === 'unchecked' && report.error) {
            failures.set(
              report.assetId,
              (failures.get(report.assetId) ?? 0) + 1,
            );
          } else if (report.sight) {
            failures.delete(report.assetId);
          }
        }
        setHealthByKey((prev) => {
          const next = new Map(prev.get(publicKey));
          for (const report of reports) {
            if (report.resolution === 'removed') {
              next.delete(report.assetId);
            } else if (report.sight || report.error) {
              // A record an action holds comes back unread: keep its last view.
              next.set(report.assetId, healthView(report));
            }
          }
          return withKey(prev, publicKey, next);
        });

        const resolved = reports.filter((r) => r.resolution !== 'none');
        if (
          resolved.length > 0 ||
          rowsDisagree(reports, registeredAssetsRef.current)
        ) {
          // Rows and balances follow (also when an earlier refresh failed, e.g. the node
          // dropped with the transaction). This refresh doesn't start another check.
          await refreshRegisteredAssets();
          if (selectedPublicKeyRef.current !== publicKey) return;
          for (const report of resolved) {
            const name =
              assetDetailsMapRef.current.get(report.assetId)?.name ||
              `asset ${report.assetId}`;
            notifyResolution(report, name, givenBefore.get(report.assetId));
          }
        }
      } catch (err) {
        // `resolveAccountStates` reports chain errors per record; this is a bug guard.
        console.error('[Asset Provider] State check failed:', err);
      } finally {
        setCheckingByKey((prev) => {
          const next = new Set(prev.get(publicKey));
          for (const id of ids) next.delete(id);
          return withKey(prev, publicKey, next);
        });
        setHealthRound((n) => n + 1);
      }
    },
    [polkadotApi, selectedKey, refreshRegisteredAssets],
  );

  // Load the registered assets when the selected key changes, then check their states against
  // the chain (the rows show from storage first; they don't wait for the check).
  useEffect(() => {
    if (selectedKey && polkadotApi) {
      void refreshRegisteredAssets().then(() => checkStateHealth());
    }
  }, [selectedKey, polkadotApi, refreshRegisteredAssets, checkStateHealth]);

  // While any state is pending, check those again: every 30 s while waiting for an era end, or
  // after a check that couldn't reach the node; every 5 min while waiting for a proof to expire,
  // for a registration with no known era end (legacy, or a wallet that signs raw), and after
  // `UNCHECKED_BACKOFF_AFTER` failed checks in a row. A leaf below the scan window (`scan`) is
  // not polled: the tree only grows, so a repeat can't find it ("Check now" still can be used).
  const pendingKey = useMemo(() => {
    // A state that doesn't decode is reported unchecked too: there is nothing to retry.
    const undecodable = new Set(
      registeredAssets
        .filter(
          (a) =>
            a.stateStatus === 'unsupported' || a.stateStatus === 'unreadable',
        )
        .map((a) => a.assetId),
    );
    return [...stateHealth]
      .filter(
        ([id, view]) =>
          (view.status === 'pending' && view.waitingFor !== 'scan') ||
          (view.status === 'unchecked' && !undecodable.has(id)),
      )
      .map(([id, view]) => {
        const slow =
          view.waitingFor === 'proofExpiry' ||
          (view.waitingFor === 'eraEnd' && view.discardAtBlock === undefined) ||
          (view.status === 'unchecked' &&
            (failedChecksRef.current.get(id) ?? 0) >= UNCHECKED_BACKOFF_AFTER);
        return `${id}:${slow ? 'slow' : 'fast'}`;
      })
      .sort()
      .join(',');
  }, [stateHealth, registeredAssets]);
  useEffect(() => {
    if (!pendingKey) return;
    const entries = pendingKey.split(',').map((e) => e.split(':'));
    const fast = entries.some(([, pace]) => pace === 'fast');
    const timer = setTimeout(
      () => void checkStateHealth(entries.map(([id]) => id)),
      fast ? 30_000 : 300_000,
    );
    return () => clearTimeout(timer);
  }, [pendingKey, healthRound, checkStateHealth]);

  // Create asset operation
  const createAsset = useCallback(
    async (params: CreateAssetParams): Promise<string> => {
      // Signed by the account selected now, or not at all (`bindSigner`).
      const submit = bindSigner();
      if (!polkadotApi) throw new Error('Not connected to Polymesh');
      if (!selectedAccount) throw new Error('No account selected');
      const toast = startOperationToast({
        idPrefix: 'create-asset',
        title: 'Creating asset',
        message: 'Encoding metadata and building transaction...',
      });

      try {
        const result = await createConfidentialAsset({
          name: params.name,
          symbol: params.symbol,
          decimals: params.decimals,
          metadata: params.metadata,
          mediators: params.mediators,
          auditors: params.auditors,
          polkadotApi,
          submitTransaction: submit,
        });

        chainRecords?.remember(result.chainRecord, [
          { assetId: result.assetId },
        ]);
        // Refresh owned assets
        await refreshOwnedAssets();

        toast.succeed({
          title: 'Asset created',
          message: `Asset ${params.name} created successfully!`,
        });

        return result.assetId;
      } catch (err) {
        if (isPasswordEntryCancelled(err)) {
          // Cancelled unlock: close the progress toast instead of showing a failure.
          toast.cancel();
          throw err;
        }
        const notice = assetFailureNotice('create', err);
        if (notice.color === 'red') {
          console.error('[Asset Provider] Failed to create asset:', err);
        }
        toast.fail(notice);
        throw err;
      }
    },
    [
      chainRecords,
      polkadotApi,
      selectedAccount,
      bindSigner,
      refreshOwnedAssets,
    ],
  );

  // Register asset operation
  const registerAsset = useCallback(
    async (params: RegisterAssetParams): Promise<void> => {
      // Signed by the account selected now, or not at all (`bindSigner`).
      const submit = bindSigner();
      if (!polkadotApi) throw new Error('Not connected to Polymesh');
      if (!selectedKey) throw new Error('No confidential account selected');
      if (!sdk) throw new Error('SDK not initialized');

      // A registration must never overwrite a usable saved state.
      if (
        !canRegisterAgain(
          getAccountAssetState(selectedKey.publicKey, params.assetId),
        )
      ) {
        throw new StateAlreadySavedError();
      }

      const identity = await sdk.getSigningIdentity();
      if (!identity) throw new Error('No signing identity found');
      const did = identity.did;

      const toast = startOperationToast({
        idPrefix: 'register-asset',
        title: 'Registering asset',
        message: 'Generating registration proof...',
      });

      try {
        await executeWithKey({
          operation: async (dart) => {
            // The service persists the state (also for an unknown outcome).
            const registered = await registerConfidentialAsset({
              assetId: parseInt(params.assetId, 10),
              did,
              polkadotApi,
              dart,
              submitTransaction: submit,
              onProofGenerating: () => {
                params.onProgress?.('Generating proof...');
                toast.progress('Generating zero-knowledge proof...');
              },
              onProofGenerated: () => {
                params.onProgress?.('Submitting transaction...');
                toast.progress('Proof generated, submitting transaction...');
              },
            });
            // The registration's public leaf, so that Activity needn't search the chain for it.
            if (genesisHash) {
              saveRegistrationLeaf(
                genesisHash,
                selectedKey.publicKey,
                params.assetId,
                registered.leafIndex,
              );
            }
            chainRecords?.remember(registered.chainRecord, [
              {
                accountPublicKey: registered.accountAssetState.accountPublicKey,
                assetId: params.assetId,
              },
              { assetId: params.assetId },
            ]);
          },
        });

        // Refresh registered assets
        await refreshRegisteredAssets();

        toast.succeed({
          title: 'Asset registered',
          message: 'Successfully registered with asset!',
        });

        params.onProgress?.('Complete');
      } catch (err) {
        if (isPasswordEntryCancelled(err)) {
          // Cancelled unlock: close the progress toast instead of showing a failure.
          toast.cancel();
          throw err;
        }
        // The service may have saved a flagged state: show it, then check it against the chain.
        await refreshRegisteredAssets();
        void checkStateHealth([params.assetId]);
        const notice = assetFailureNotice('register', err);
        if (notice.color === 'red') {
          console.error('[Asset Provider] Failed to register asset:', err);
        }
        toast.fail(notice);
        throw err;
      }
    },
    [
      chainRecords,
      polkadotApi,
      selectedKey,
      sdk,
      executeWithKey,
      refreshRegisteredAssets,
      checkStateHealth,
      bindSigner,
      genesisHash,
    ],
  );

  // Mint asset operation
  const mintAsset = useCallback(
    async (params: MintAssetParams): Promise<MintAssetResult> => {
      // Signed by the account selected now, or not at all (`bindSigner`).
      const submit = bindSigner();
      if (!polkadotApi) {
        throw new Error('Not connected to Polymesh');
      }

      const toast = startOperationToast({
        idPrefix: 'mint-asset',
        title: 'Minting asset',
        message: 'Preparing to mint...',
      });

      try {
        const identity = await sdk?.getSigningIdentity();
        if (!identity) throw new Error('No signing identity found');
        const did = identity.did;

        const result = await executeWithKey({
          operation: async (dart) => {
            if (!selectedKey) {
              throw new Error('No key selected');
            }

            const storedState = getAccountAssetState(
              selectedKey.publicKey,
              params.assetId,
            );

            if (!storedState) {
              throw new Error(
                'Account not registered with this asset. Please register first.',
              );
            }

            // The service persists the settled state for every outcome.
            return mintConfidentialAsset({
              did,
              amount: params.amount,
              record: storedState,
              polkadotApi,
              dart,
              submitTransaction: submit,
              onGeneratingProof: () => {
                params.onProgress?.('Generating proof...');
                toast.progress(
                  'Generating zero-knowledge proof (including curve tree leaf path construction)...',
                );
              },
              onSubmittingTransaction: () => {
                params.onProgress?.('Submitting transaction...');
                toast.progress(
                  'Broadcasting transaction and awaiting confirmation...',
                );
              },
            });
          },
        });

        // The asset's drawer reads it; the mint step shows `result.chainRecord` itself.
        chainRecords?.remember(result.chainRecord, [
          { assetId: params.assetId },
        ]);
        setRegisteredAssetBalances((prev) => {
          const newBalances = new Map(prev);
          newBalances.set(params.assetId, result.balance.toString());
          return newBalances;
        });

        // Force refresh asset details to get updated totalSupply
        await fetchAssetDetails(params.assetId, true);

        const assetDetails = assetDetailsMapRef.current.get(params.assetId);
        const displayAmount = formatAmount(
          params.amount,
          assetDetails?.decimals ?? 0,
        );

        toast.succeed({
          title: 'Asset minted',
          message: `Successfully minted ${displayAmount} tokens!`,
        });

        params.onProgress?.('Complete');

        return result;
      } catch (err) {
        if (isPasswordEntryCancelled(err)) {
          // Cancelled unlock: close the progress toast instead of showing a failure.
          toast.cancel();
          throw err;
        }
        // The service may have persisted a settled, pendingUnknown or stale state: reload the
        // rows, and check an unknown or stale state against the chain.
        await refreshRegisteredAssets();
        if (
          err instanceof TransactionOutcomeUnknownError ||
          err instanceof StateStaleError
        ) {
          void checkStateHealth([params.assetId]);
        }
        // The state was spent by a transaction this page didn't make (the service flagged it
        // `stale`): check it once the block that spent it is finalized, as the leg flows do.
        resyncAfterNullifierUsed(
          polkadotApi,
          refusedDispatchError(err, polkadotApi),
          () => checkStateHealth([params.assetId]),
        );
        const notice = assetFailureNotice('mint', err);
        if (notice.color === 'red') {
          console.error('[Asset Provider] Failed to mint asset:', err);
        }
        toast.fail(notice);
        throw err;
      }
    },
    [
      chainRecords,
      polkadotApi,
      selectedKey,
      sdk,
      bindSigner,
      fetchAssetDetails,
      executeWithKey,
      refreshRegisteredAssets,
      checkStateHealth,
    ],
  );

  // ==========================================================================
  // Asset administration (freeze, key update)
  // ==========================================================================

  /**
   * Runs one asset administration call: a progress notification, the service, then the asset
   * is read again. A lost transaction is re-read and reported as `AssetAdminOutcomeUnknownError`
   * with what the chain holds now; nothing local is kept (these calls change no account state).
   */
  const runAssetAdmin = useCallback(
    async <R extends { chainRecord: ChainRecord }>(
      action: AssetAdminAction,
      assetId: string,
      signer: string | undefined,
      run: (submit: ReturnType<typeof bindSigner>) => Promise<R>,
      readNow: () => Promise<string>,
    ): Promise<R> => {
      // Signed by the account selected when the action was opened (or now), never another.
      const submit =
        signer !== undefined
          ? bindToSigner(submitTransaction, signer)
          : bindSigner();
      if (!polkadotApi) throw new Error('Not connected to Polymesh');
      if (!selectedAccount) throw new Error('No account selected');
      const name =
        assetDetailsMapRef.current.get(assetId)?.name || `asset ${assetId}`;
      const titles = {
        freeze: ['Freezing transfers', `Transfers of ${name} frozen`],
        unfreeze: ['Unfreezing transfers', `Transfers of ${name} unfrozen`],
        updateKeys: [
          'Changing auditors and mediators',
          `Auditors and mediators of ${name} changed`,
        ],
      }[action];
      const toast = startOperationToast({
        idPrefix: `asset-admin-${action}`,
        title: titles[0],
        message: 'Waiting for the signature and the block...',
      });
      try {
        const result = await run(submit);
        chainRecords?.remember(result.chainRecord, [{ assetId }]);
        await fetchAssetDetails(assetId, true);
        void refreshOwnedAssets();
        toast.succeed({
          title: titles[1],
          message: 'The chain recorded the change.',
        });
        return result;
      } catch (caught) {
        let err = caught;
        if (isTransactionError(err) && err.submission.stage === 'lost') {
          let now: string;
          try {
            now = await readNow();
          } catch (readErr) {
            console.warn('[Asset Provider] Re-read failed:', readErr);
            now = 'it could not be read';
          }
          err = new AssetAdminOutcomeUnknownError(
            unknownOutcomeText(action, now),
            caught,
          );
        }
        await fetchAssetDetails(assetId, true);
        void refreshOwnedAssets();
        const failure = assetAdminFailure(action, err);
        if (failure.color === 'red') {
          console.error('[Asset Provider] Asset administration failed:', err);
        }
        toast.fail(failure);
        throw err;
      }
    },
    [
      chainRecords,
      polkadotApi,
      selectedAccount,
      bindSigner,
      submitTransaction,
      fetchAssetDetails,
      refreshOwnedAssets,
    ],
  );

  const setAssetFrozen = useCallback(
    (params: SetAssetFrozenParams): Promise<SetAssetFrozenResult> =>
      runAssetAdmin(
        params.frozen ? 'freeze' : 'unfreeze',
        params.assetId,
        params.signer,
        (submit) =>
          setConfidentialAssetFrozen({
            assetId: params.assetId,
            frozen: params.frozen,
            polkadotApi: polkadotApi!,
            submitTransaction: submit,
          }),
        async () =>
          freezeNowText(
            (await queryAssetFreeze(polkadotApi!, params.assetId)).frozenBy,
          ),
      ),
    [runAssetAdmin, polkadotApi],
  );

  const updateAssetKeys = useCallback(
    (params: UpdateAssetKeysParams): Promise<UpdateAssetKeysResult> =>
      runAssetAdmin(
        'updateKeys',
        params.assetId,
        params.signer,
        (submit) =>
          updateConfidentialAssetKeys({
            assetId: params.assetId,
            auditors: params.auditors,
            mediators: params.mediators,
            expected: params.expected,
            polkadotApi: polkadotApi!,
            submitTransaction: submit,
          }),
        async () =>
          keySetNowText(await queryAssetKeySet(polkadotApi!, params.assetId)),
      ),
    [runAssetAdmin, polkadotApi],
  );

  // Who froze each owned or registered asset, live.
  const freezeIds = useMemo(
    () => [...ownedAssetIds, ...registeredAssets.map((a) => a.assetId)],
    [ownedAssetIds, registeredAssets],
  );
  const freezeStates = useAssetFreezeStates(freezeIds);

  // Delete the local account state of an asset (one saved by an unsupported version, one that
  // can't be read, or one whose last outcome is unknown). The caller confirms with the user
  // first. Refused while an action is using the state.
  const removeAccountState = useCallback(
    async (assetId: string): Promise<void> => {
      if (!selectedKey) throw new Error('No confidential account selected');
      if (isStateLocked(selectedKey.publicKey, assetId)) {
        throw new StateInUseError();
      }
      deleteAccountAssetState(selectedKey.publicKey, assetId);
      await refreshRegisteredAssets();
    },
    [selectedKey, refreshRegisteredAssets],
  );

  const value = {
    assetDetailsMap: assetDetailsMapRef.current,
    ownedAssetIds,
    registeredAssetBalances,
    ownedAssets,
    registeredAssets,
    isLoading: isLoadingOwnedAssets || isLoadingRegisteredAssets,
    isLoadingOwnedAssets,
    isLoadingRegisteredAssets,
    ownedAssetsLoaded:
      accountIdentity !== null && ownedAssetsLoadedFor === accountIdentity,
    registeredAssetsLoaded:
      selectedKey !== null &&
      registeredAssetsLoadedFor === selectedKey.publicKey,
    error,
    createAsset,
    registerAsset,
    mintAsset,
    setAssetFrozen,
    updateAssetKeys,
    freezeStates,
    getAssetDetails,
    ensureAssetDetails,
    refreshOwnedAssets,
    refreshRegisteredAssets,
    removeAccountState,
    stateHealth,
    checkingStateHealth,
    checkStateHealth,
  };

  return (
    <AssetContext.Provider value={value}>{children}</AssetContext.Provider>
  );
}

/** A report as the UI keeps it: without its record (no bigint, nothing secret). */
function healthView(report: StateHealthReport): StateHealthView {
  const { record: _record, ...view } = report;
  void _record;
  return view;
}

const NO_HEALTH: ReadonlyMap<string, StateHealthView> = new Map();
/** Failed checks in a row after which an unchecked state is polled every 5 min, not 30 s. */
const UNCHECKED_BACKOFF_AFTER = 3;
const NO_IDS: ReadonlySet<string> = new Set();

/** `map` with `key` set to `value` (a new map). */
function withKey<V>(
  map: ReadonlyMap<string, V>,
  key: string,
  value: V,
): ReadonlyMap<string, V> {
  return new Map(map).set(key, value);
}

/** One notification for a state the check resolved. */
function notifyResolution(
  report: StateHealthReport,
  name: string,
  handedOver?: { settlementRef: string; submitter: string },
): void {
  const leaf = report.leafIndex ?? report.sight?.pendingLeafIndex ?? '?';
  if (handedOver && report.resolution === 'committed') {
    notifications.show({
      title: 'Transfer settled',
      message: settledLine(shortenHex(handedOver.settlementRef)),
      color: 'green',
      autoClose: 8000,
    });
    return;
  }
  if (
    handedOver &&
    report.resolution === 'discarded' &&
    report.discardReason === 'proofExpired'
  ) {
    notifications.show({
      title: 'Proof expired',
      message: expiredLine(handedOver.submitter),
      color: 'blue',
      autoClose: 8000,
    });
    return;
  }
  switch (report.resolution) {
    case 'committed':
    case 'restoredAndCommitted':
      notifications.show({
        title: 'State updated from the chain',
        message: `The last transaction for ${name} did land. Its state was committed at leaf ${leaf}.`,
        color: 'green',
        autoClose: 8000,
      });
      return;
    case 'discarded':
      notifications.show({
        title: 'Pending update dropped',
        message:
          report.discardReason === 'eraEnded'
            ? // A shelved update can still be replayed until its proof expires.
              `The last transaction for ${name} was not included before its era ended. The balance is unchanged. The dropped update is kept aside until its proof expires, and is applied if it lands after all.`
            : report.discardReason === 'neverSigned'
              ? `The last transaction for ${name} was never signed, so it was not sent. The balance is unchanged.`
              : `The last transaction for ${name} did not land and can no longer be included. The balance is unchanged.`,
        color: 'blue',
        autoClose: 8000,
      });
      return;
    case 'leafIndexSet':
      notifications.show({
        title: 'State restored from your keys',
        message: `The registration of ${name} was found on chain at leaf ${leaf}.`,
        color: 'green',
        autoClose: 8000,
      });
      return;
    case 'removed':
      notifications.show({
        title: 'Registration not sent',
        message: `The registration of ${name} never reached the chain. You can register again.`,
        color: 'blue',
        autoClose: 8000,
      });
      return;
    case 'markedStale':
      notifications.show({
        title: 'Resync needed',
        // The title already says it.
        message: STALE_STATE_MESSAGE.replace(/^Resync needed\. /, ''),
        color: 'red',
        autoClose: false,
      });
      return;
    case 'none':
      return;
  }
}

/** True when a check reports a state differently from the rows as last loaded. */
function rowsDisagree(
  reports: StateHealthReport[],
  rows: AssetDetails[],
): boolean {
  const shown: Record<StateHealthReport['status'], string | undefined> = {
    current: 'ok',
    pending: 'pendingUnknown',
    stale: 'stale',
    unchecked: undefined,
  };
  return reports.some((report) => {
    const expected = shown[report.status];
    if (expected === undefined || !report.sight) return false;
    const row = rows.find((r) => r.assetId === report.assetId);
    return row?.stateStatus !== expected;
  });
}
