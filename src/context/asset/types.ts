import type { ChainRecord } from '@/services/confidential/chainRecord';
/**
 * Asset Context Types
 */

import type { FreezeStates } from '@/hooks/useAssetFreezeStates';
import type { AssetKeySet } from '@/services/confidential/assetKeys';
import type { SetAssetFrozenResult } from '@/services/confidential/setAssetFrozen';
import type { StateHealthView } from '@/services/confidential/stateHealth';
import type { UpdateAssetKeysResult } from '@/services/confidential/updateAssetKeys';
import type { AssetDetails, AssetMetadata } from '@/types/asset';

export interface AssetContextValue {
  // Asset state - simplified to single source of truth
  assetDetailsMap: Map<string, AssetDetails>; // All asset details by assetId
  ownedAssetIds: string[]; // Asset IDs owned by current DID
  /** Balances (smallest unit, decimal strings) of registered assets whose state decoded. */
  registeredAssetBalances: Map<string, string>;

  // Derived arrays - automatically updated from above data
  ownedAssets: AssetDetails[]; // Assets owned by current DID
  /**
   * Assets registered to the confidential account, each with `stateStatus`. `balance` is set
   * only when the local state decoded.
   */
  registeredAssets: AssetDetails[];

  isLoading: boolean; // Either list is loading
  isLoadingOwnedAssets: boolean;
  isLoadingRegisteredAssets: boolean;
  /** True once `ownedAssets` has loaded for the current DID. */
  ownedAssetsLoaded: boolean;
  /** True once `registeredAssets` has loaded for the selected confidential key. */
  registeredAssetsLoaded: boolean;
  error: string | null;

  // Asset operations
  createAsset: (params: CreateAssetParams) => Promise<string>; // Returns asset ID
  registerAsset: (params: RegisterAssetParams) => Promise<void>;
  mintAsset: (params: MintAssetParams) => Promise<MintAssetResult>;
  /**
   * Freezes (`frozen: true`) or unfreezes an asset as its owner. Shows the notifications and
   * refreshes the asset. Rejects with the service's error, or `AssetAdminOutcomeUnknownError`.
   */
  setAssetFrozen: (
    params: SetAssetFrozenParams,
  ) => Promise<SetAssetFrozenResult>;
  /** Replaces an asset's auditors and mediators as its owner; as `setAssetFrozen`. */
  updateAssetKeys: (
    params: UpdateAssetKeysParams,
  ) => Promise<UpdateAssetKeysResult>;
  /**
   * Who froze each owned or registered asset, live (`useAssetFreezeStates`). A missing ID is
   * not known.
   */
  freezeStates: FreezeStates;

  // Asset queries
  /** Fetch and cache asset details. Pass `forceRefresh` to bypass the cache. */
  getAssetDetails: (
    assetId: string,
    forceRefresh?: boolean,
  ) => Promise<AssetDetails | null>;
  /**
   * Loads the details of the assets in `assetIds` not yet in `assetDetailsMap`. A failed read
   * is skipped; never rejects.
   */
  ensureAssetDetails: (assetIds: readonly string[]) => Promise<void>;

  // Data refresh
  refreshOwnedAssets: () => void;
  refreshRegisteredAssets: () => Promise<void>;
  /** Delete the local account state of an asset (after the user confirmed). */
  removeAccountState: (assetId: string) => Promise<void>;

  // State health
  /** The last chain check of each saved state, by asset ID. Plain values only. */
  stateHealth: ReadonlyMap<string, StateHealthView>;
  /** Asset IDs being checked right now. */
  checkingStateHealth: ReadonlySet<string>;
  /**
   * Checks saved states against the chain (`resolveAccountStates`) and resolves what it can:
   * every saved state of the selected key, or only `assetIds`. Never rejects.
   */
  checkStateHealth: (assetIds?: string[]) => Promise<void>;
}

export interface CreateAssetParams {
  name: string;
  symbol: string;
  decimals: number; // Number of decimal places for divisibility - 0 to 8 (max)
  metadata: AssetMetadata;
  mediators: string[]; // Encryption public key hex strings
  auditors: string[]; // Encryption public key hex strings
}

/** Every asset administration call is bound to an account. */
interface AssetAdminParams {
  assetId: string;
  /**
   * The account (address) selected when the action was opened: the call is never signed by
   * another (`bindToSigner`). Defaults to the account selected when the call starts.
   */
  signer?: string;
}

export interface SetAssetFrozenParams extends AssetAdminParams {
  frozen: boolean;
}

export interface UpdateAssetKeysParams extends AssetAdminParams {
  /** Encryption public keys (hex): the complete new lists. */
  auditors: string[];
  mediators: string[];
  /** The key set the form was opened on. */
  expected: AssetKeySet;
}

export interface RegisterAssetParams {
  assetId: string;
  onProgress?: (step: string) => void;
}

export interface MintAssetParams {
  assetId: string;
  /** Amount in the asset's smallest unit: `parseAmount(input, decimals)`. */
  amount: bigint;
  onProgress?: (step: string) => void;
}

export interface MintAssetResult {
  txHash: string;
  blockNumber: number;
  blockHash: string;
  /** What the chain recorded, as public data (display only). */
  chainRecord?: ChainRecord;
}
