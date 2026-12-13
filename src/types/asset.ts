/**
 * Confidential Asset Type Definitions
 */

import type { FreezeOrigin } from '@/services/confidential/setAssetFrozen';
import type { StateHealthView } from '@/services/confidential/stateHealth';
import type { PolymeshDartBpAssetAssetKeys } from '@polkadot/types/lookup';
import type { TransitionKind } from '@polymesh/dart-wasm';

/**
 * Metadata template types for common asset classes
 */
export type AssetTemplateType =
  | 'basic'
  | 'currency'
  | 'equity'
  | 'debt'
  | 'fund'
  | 'commodity'
  | 'real-estate'
  | 'derivative'
  | 'structured-product'
  | 'credit-entitlement'
  | 'custom';

/**
 * Comprehensive metadata structure for confidential assets
 * Stored on-chain in the asset's data field (max ~8KB)
 */
export interface AssetMetadataKnownFields {
  // ===== Universal Fields (Required/Common) =====
  /** Broad category (e.g. "Equity", "Debt") */
  assetType: string;
  /** Specific type (e.g. "Common Stock", "Convertible Bond") */
  assetSubType?: string;
  /** Detailed description of the asset */
  description?: string;
  /** ISO 4217 currency code (USD, EUR, GBP) */
  currency?: string;
  /** Legal name of the issuing entity */
  issuer?: string;
  /** LEI or company registration number */
  issuerIdentifier?: string;
  /** Legal jurisdiction (US, UK, SG, etc.) */
  jurisdiction?: string;
  /** Official website URL */
  website?: string;
  /** URL to whitepaper, prospectus, or offering document */
  whitepaper?: string;
  /** URI to off-chain metadata (JSON/IPFS) for mutable data */
  metadataUri?: string;

  // ===== Financial Identifiers =====
  /** International Securities Identification Number (12 chars) */
  isin?: string;
  /** CUSIP identifier (9 chars, North America) */
  cusip?: string;
  /** CUSIP International Numbering System (9 chars, non-US/CA) */
  cins?: string;
  /** Stock Exchange Daily Official List (7 chars, UK) */
  sedol?: string;
  /** Financial Instrument Global Identifier (12 chars) */
  figi?: string;
  /** Legal Entity Identifier of the issuer (20 chars) */
  lei?: string;

  // ===== Currency Template Fields =====
  peggedCurrency?: string;
  pegMechanism?:
    | 'fiat-backed'
    | 'crypto-collateralized'
    | 'algorithmic'
    | 'hybrid';
  collateralType?: string;
  reserveAuditor?: string;
  attestationFrequency?: 'real-time' | 'daily' | 'monthly' | 'quarterly';
  redeemable?: 'yes' | 'no' | 'qualified-only';
  minimumRedemption?: number;
  redemptionFee?: number;

  // ===== Equity Template Fields =====
  shareClass?: string;
  votingRights?: 'voting' | 'non-voting' | 'limited' | 'super-voting';
  dividendRights?: 'cumulative' | 'non-cumulative' | 'participating' | 'none';
  parValue?: number;
  authorizedShares?: string;
  liquidationPreference?: number;
  conversionRights?: string;
  transferRestrictions?: string;
  registrar?: string;

  // ===== Debt Template Fields =====
  debtType?: string;
  issueDate?: string;
  maturityDate?: string;
  couponRate?: number;
  couponType?: 'fixed' | 'floating' | 'zero-coupon' | 'step-up';
  paymentFrequency?: string;
  dayCountConvention?: string;
  seniority?: string;
  collateral?: string;
  callable?: 'yes' | 'no';
  callDate?: string;
  callPrice?: number;
  putable?: 'yes' | 'no';
  putDate?: string;
  creditRating?: string;
  ratingAgency?: string;
  guarantor?: string;
  covenants?: string;

  // ===== Fund Template Fields =====
  fundType?: string;
  fundManager?: string;
  managementFee?: number;
  performanceFee?: number;
  inceptionDate?: string;
  initialNav?: number;
  benchmark?: string;
  investmentObjective?: string;
  assetClass?: string;
  minimumInvestment?: number;
  redemptionPeriod?: string;
  lockupPeriod?: string;
  administrator?: string;
  custodian?: string;
  auditor?: string;

  // ===== Commodity Template Fields =====
  commodityCategory?: string;
  specificCommodity?: string;
  grade?: string;
  purity?: string;
  standardUnit?: string;
  tokensPerUnit?: number;
  deliveryLocation?: string;
  contractStandard?: string;
  assayProvider?: string;
  insuranceProvider?: string;
  auditFrequency?: string;

  // ===== Real Estate Template Fields =====
  propertyType?: string;
  propertyAddress?: string;
  propertyIdentifier?: string;
  totalValue?: number;
  valuationDate?: string;
  valuationFirm?: string;
  totalArea?: string;
  yearBuilt?: number;
  occupancyStatus?: string;
  occupancyRate?: number;
  annualRentalIncome?: number;
  propertyManager?: string;
  titleStatus?: string;
  encumbrances?: string;

  // ===== Derivative Template Fields =====
  derivativeType?: string;
  underlyingAsset?: string;
  underlyingIdentifier?: string;
  strikePrice?: number;
  settlementType?: string;
  contractSize?: number;
  tickSize?: number;
  marginRequirement?: number;
  fundingRate?: number;
  exerciseStyle?: string;
  clearingHouse?: string;

  // ===== Structured Product Template Fields =====
  productType?: string;
  underlyingAssets?: string;
  issuePrice?: number;
  capitalProtection?: number;
  barrierLevel?: number;
  barrierType?: string;
  participationRate?: number;
  cap?: number;
  observationDates?: string;
  autocallTrigger?: number;
  payoffFormula?: string;
  calculationAgent?: string;

  // ===== Credit/Entitlement Template Fields =====
  creditCategory?: string;
  projectType?: string;
  vintageYear?: number;
  certifyingStandard?: string;
  geography?: string;
  methodology?: string;
  verificationBody?: string;
  registryId?: string;
  registry?: string;
  retirementEligible?: string;
  projectId?: string;
  expirationDate?: string;

  // ===== Digital Token Template Fields =====
  tokenCategory?: string;
  platform?: string;
  utility?: string;
  maxSupply?: string;
  initialSupply?: string;
  supplyModel?: string;
  inflationRate?: number;
  mintingMechanism?: string;
  burningMechanism?: string;
  stakingAvailable?: string;
  stakingReward?: number;
  vestingSchedule?: string;
  governanceModel?: string;
}

export type AssetMetadataKey = keyof AssetMetadataKnownFields;

export interface AssetMetadata extends AssetMetadataKnownFields {
  // ===== Custom Fields =====
  /** Additional user-defined fields */
  [key: string]: string | number | boolean | undefined;
}

/**
 * Complete asset details from chain
 * Includes all fields from PalletConfidentialAssetsDartAssetDetail
 */
export interface AssetDetails {
  /** Asset ID */
  assetId: string;
  /** Asset name (queried from confidentialAssetNames) */
  name: string;
  /** Asset symbol/ticker (queried from confidentialAssetSymbols) */
  symbol: string;
  /** Number of decimal places (queried from confidentialAssetDecimals) */
  decimals: number;
  /** Total supply from chain (raw value, not scaled by decimals) */
  totalSupply: string;
  /** Owner DID from chain */
  ownerDid: string;
  /** Decoded metadata from chain data field */
  metadata?: AssetMetadata;
  /** Array of mediator account public keys (hex strings) */
  mediators: string[];
  /**
   * Auditor encryption public keys (hex strings).
   *
   * The chain stores auditor and mediator encryption keys together in `encKeys`. This list is
   * `encKeys` minus each mediator account's own encryption key. A mediator using a shared key
   * (`distributeEncryptionKey`) can't be told apart from an auditor, so that key stays in this list.
   */
  auditors: string[];
  /**
   * Raw asset keys from chain (PolymeshDartBpAssetAssetKeys)
   * Includes `encKeys` and `mediators`, held in-memory only — never persisted.
   */
  assetKeysRaw?: PolymeshDartBpAssetAssetKeys;
  /**
   * Whether the asset is frozen (`confidentialAssets.assetFrozen`). No new transfer of it can be
   * built: the chain's `AssetIsFrozen` is only for legs that reveal their asset ID, which this
   * app never builds; for its legs the library refuses to build a proof on the frozen asset
   * leaf. Transfers created before the freeze are not stopped.
   */
  frozen: boolean;
  /**
   * Who froze the asset (`confidentialAssets.assetFrozen`): `'Issuer'`, `'Root'`, null when it
   * is not frozen, undefined when the read failed (never shown as "not frozen").
   */
  frozenBy?: FreezeOrigin | null;
  /**
   * Current balance in the smallest unit, as a decimal string (only present for registered
   * assets whose account state decoded). Never a placeholder `0` for an unreadable state.
   */
  balance?: string;
  /** For registered assets: how the local account state loaded. */
  stateStatus?: AccountStateStatus;
  /**
   * For registered assets: no usable state on this device (none, or an interrupted
   * registration without a leaf index), so registering again is allowed (`canRegisterAgain`).
   */
  canRegisterAgain?: boolean;
  /**
   * For registered assets whose state decoded: its `nullifier()`, `commitment()` and
   * `pendingCommitment()` (public values: what the chain sees), for the state health panel.
   */
  stateHashes?: {
    nullifier?: string;
    commitment?: string;
    pendingCommitment?: string;
  };
  /** For registered assets: the saved state's proof is handed over to another submitter. */
  handedOver?: HandedOverView;
  /** Timestamp when details were fetched/cached */
  fetchedAt: number;
}

/**
 * Account asset state storage record
 * Stores the WASM AccountAssetState for a specific account-asset pair
 */
export interface AccountAssetStateRecord {
  version: 1;
  /** Account public key (hex) */
  accountPublicKey: string;
  /** Asset ID */
  assetId: string;
  /**
   * `AccountAssetState.toBytes()` (base64). v1 bytes are versioned (magic `DWAS`); bytes saved
   * by a pre-v1 build make `fromBytes` throw `UnsupportedStateVersion`.
   */
  stateBytes: string;
  /** Last known leaf index (bigint as a decimal string); null until the leaf index is set. */
  leafIndex: string | null;
  /**
   * The state's last transaction has an unknown outcome (it may have landed). Its pending state
   * (or, for a registration, its unset leaf index) is kept until it is checked against the chain.
   */
  pendingUnknown?: boolean;
  /**
   * Set with `pendingUnknown` while the wallet has not signed the transaction yet. Nothing can
   * have been sent, so a record still marked this way with no action running is discarded back
   * to its committed state by the state check (rules A6 and B5). Cleared once signed.
   */
  awaitingSignature?: boolean;
  /**
   * What is known about the transaction of the pending update (its kind, proof root block and,
   * once signed, the block its mortal era ends). Set with `pendingUnknown`; absent on records
   * flagged before it existed (legacy).
   */
  pendingTx?: PendingTxInfo;
  /**
   * Pending updates discarded because their own extrinsic expired, kept until their proof expires
   * so that a late landing (a replayed proof, a retracted block) can still be committed. At most
   * `MAX_SHELVED` (16), newest last.
   */
  shelved?: ShelvedUpdate[];
  /**
   * The finalized chain shows this state's nullifier spent by an update this device doesn't hold
   * (another device, or a restored backup). Proofs are refused until it is resynced.
   */
  stale?: boolean;
  /** Last update timestamp */
  updatedAt: number;
}

/** What the record knows about the transaction of its pending update. Nothing here is secret. */
export interface PendingTxInfo {
  /** `proof.updateKind()`; `'AccountAssetRegistration'` for a registration. */
  kind: TransitionKind | 'AccountAssetRegistration';
  /** `proof.rootBlock()`; null for a registration (its proof names no root). */
  rootBlock: number | null;
  /**
   * The first block at which the signed extrinsic can no longer be included (its mortal era's
   * death). Absent until signed, and when the signer showed no payload (immortal, `signRaw`).
   */
  mortalUntilBlock?: number;
  /**
   * The proof was given to another person to submit in an instant settlement bundle
   * (`executeInstantSettlement`). Never set together with `mortalUntilBlock`: a bundle can be
   * signed again, so the end of one extrinsic's era proves nothing. The update ends when the
   * chain shows it (the state check commits it), when its proof expires, or when it is withdrawn
   * (`withdrawHandedOverProof`).
   */
  handedOver?: { settlementRef: string; submitter: string };
}

/** A pending update discarded because its own extrinsic expired, kept until its proof expires. */
export interface ShelvedUpdate {
  /** `toBytes()` (base64) of the state still holding the pending update. */
  stateBytes: string;
  /** That pending update's commitment (`pendingCommitment()`), 0x + lowercase hex. */
  commitment: string;
  kind: PendingTxInfo['kind'];
  rootBlock: number | null;
  shelvedAt: number;
}

/**
 * How the local account state of a registered asset loaded.
 * - `ok`: decoded; the balance is known.
 * - `pendingUnknown`: decoded, but its last transaction's outcome is unknown.
 * - `stale`: decoded, but the chain shows its nullifier spent by an update this device doesn't
 *   hold. Proofs are refused.
 * - `unsupported`: saved by an older, unsupported version (`UnsupportedStateVersion`).
 * - `unreadable`: corrupted (any other decode error).
 * - `missing`: registered on chain, but this device has no local state for it.
 */
export type AccountStateStatus =
  | 'ok'
  | 'pendingUnknown'
  | 'stale'
  | 'unsupported'
  | 'unreadable'
  | 'missing';

/**
 * Display-ready asset data with formatted amounts
 * Used for rendering assets in tables and cards
 */
/** A row's view of a handed-over proof (`PendingTxInfo.handedOver`). Public values. */
export interface HandedOverView {
  settlementRef: string;
  /** SS58 address of the account the proof was built for. */
  submitter: string;
  /**
   * Chain time (ms, decimal) after which the proof's account tree root is too old, so it can
   * never land; null when it couldn't be read.
   */
  expiresAtMs: string | null;
}

export interface DisplayAsset {
  /** Asset name */
  name: string;
  /** Asset symbol/ticker */
  symbol: string;
  /** Formatted balance (if available) */
  balance?: string;
  /** Formatted total supply */
  totalSupply?: string;
  /** Asset ID */
  id: string;
  /** Whether user is registered for this asset */
  isRegistered: boolean;
  /** For registered assets: how the local account state loaded */
  stateStatus?: AccountStateStatus;
  /** For registered assets: registering again is allowed (no usable state on this device) */
  canRegisterAgain?: boolean;
  /**
   * Shown in place of the balance when the saved balance must not be shown as current:
   * `Pending` while the last outcome is unknown, `Unknown` for a stale state.
   */
  balanceNote?: 'Pending' | 'Unknown';
  /** For registered assets: the last chain check of the saved state */
  stateHealth?: StateHealthView;
  /** For registered assets: the saved state is being checked against the chain right now */
  checkingStateHealth?: boolean;
  /** For registered assets: the saved state's proof is handed over to another submitter. */
  handedOver?: HandedOverView;
  /** Number of decimal places */
  decimals?: number;
  /** Asset type from metadata */
  assetType?: string;
  /** Asset subtype from metadata */
  assetSubType?: string;
}
