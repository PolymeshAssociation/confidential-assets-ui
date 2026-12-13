import type { ChainRecord } from '@/services/confidential/chainRecord';
import type { PartyRole } from '@/types/roles';
/**
 * Settlement context types: the context value and the inputs and outputs of its actions.
 */

import type {
  InstantSettlementStep,
  SettlementBundleV1,
  SubmitBundleStep,
} from '@/services/confidential/settlement';
import type { SettlementDraftRecord } from '@/services/storage/draftStorage';
import type { AccountAssetStateRecord } from '@/types/asset';
import type {
  DecryptedLegResult,
  SettlementDetailsChainData,
  SettlementLegDetails,
  SettlementRecord,
  SettlementRole,
} from '@/types/settlement';

/** An account's public keys, as `0x` hex. */
export interface PartyKeys {
  accountPublicKey: string;
  encryptionPublicKey: string;
}

export interface CreateSettlementLegInput {
  assetId: string;
  /** Amount in the asset's smallest unit (`parseAmount(input, decimals)`). `0n` is allowed. */
  amount: bigint;
  sender: PartyKeys;
  receiver: PartyKeys;
}

export interface CreateSettlementInput {
  legs: CreateSettlementLegInput[];
  /** UTF-8 text, stored on chain as is (publicly visible). */
  memo?: string;
  onProgress?: (step: string) => void;
}

export interface CreateSettlementOutput {
  settlementId: string;
  txHash: string;
  blockNumber: number;
  /** The memo as the proof carries it (text). */
  memo?: string;
  legCount: number;
  /** What the chain recorded, as public data (display only). */
  chainRecord?: ChainRecord;
}

/** One sender or receiver of an instant settlement, after it. Plain values only. */
export interface SettledParty {
  /** The key's name in this browser. */
  name: string;
  accountPublicKey: string;
  assetId: string;
  legId: number;
  role: PartyRole;
  /** The balance after the transfer (decimal, smallest unit). */
  balance: string;
  /** `flagged`: its event was missing; its saved state is being checked against the chain. */
  status: 'committed' | 'flagged';
  /** Public: the nullifier its proof spent, its new commitment and leaf index. */
  nullifier: string;
  commitment?: string;
  leafIndex?: string;
}

export interface SettleInstantlyInput extends CreateSettlementInput {
  onStep?: (step: InstantSettlementStep) => void;
}

export interface SettleInstantlyOutput extends CreateSettlementOutput {
  parties: SettledParty[];
  /** Size of the bundle in bytes, and how many proofs it holds. */
  proofBytes: number;
  proofCount: number;
  /** The SS58 address that signed: every proof was built for it. */
  submitter: string;
}

export interface CreateDraftInput extends CreateSettlementInput {
  /** SS58 address of the account that will submit; default the selected wallet account. */
  submitter?: string;
  /** A local name for the drafts list (never in the shared file). */
  label?: string;
}

export interface CreateDraftOutput {
  record: SettlementDraftRecord;
  /** Chain time (ms, decimal) after which the draft can't be submitted; null if unread. */
  expiresAtMs: string | null;
  /** False when the browser's storage is full: keep the record in memory and offer the file. */
  saved: boolean;
}

/** A local party of a bundle submitted here, after it. Plain values only. */
export interface DraftLocalParty {
  name: string;
  accountPublicKey: string;
  assetId: string;
  legId: number;
  role: PartyRole;
  status: 'committed' | 'flagged';
  /** The balance after the transfer (decimal), when its state decoded. */
  balance?: string;
}

export interface SubmitDraftOutput {
  settlementId: string;
  txHash: string;
  blockNumber: number;
  chainRecord: ChainRecord;
  proofBytes: number;
  proofCount: number;
  submitter: string;
  localParties: DraftLocalParty[];
}

/** Parameters of a leg action (affirm, claim, counter update, revert). */
export interface LegActionParams {
  settlementId: string;
  legId: number;
  assetId: string;
  /** The decrypted amount, checked against the leg. `0` is valid. */
  amount?: string | number | bigint;
  onProgress?: (step: string) => void;
  suppressNotifications?: boolean;
}

export interface MediatorActionParams extends LegActionParams {
  accept?: boolean;
}

export interface SettlementContextValue {
  // ============================================================================
  // State
  // ============================================================================

  /**
   * Map of settlement IDs to their records
   */
  settlements: Map<string, SettlementRecord>;

  // ============================================================================
  // Operations
  // ============================================================================

  /**
   * Create a new settlement instruction
   */
  createSettlement: (
    params: CreateSettlementInput,
  ) => Promise<CreateSettlementOutput>;

  /**
   * Create a settlement and settle it in one transaction (`executeInstantSettlement`), when
   * every party's key is stored in this browser. Asks for each key's password in turn.
   */
  settleInstantly: (
    params: SettleInstantlyInput,
  ) => Promise<SettleInstantlyOutput>;

  /**
   * Builds a settlement proof for `submitter` (default: the selected wallet account) and saves
   * the draft record. Nothing is submitted.
   */
  createDraft: (params: CreateDraftInput) => Promise<CreateDraftOutput>;

  /**
   * Bundles a draft's collected proofs and submits them, signed by the draft's submitter, which
   * must be the selected wallet account.
   */
  submitDraft: (params: {
    record: SettlementDraftRecord;
    missing?: string[];
    onStep?: (step: SubmitBundleStep) => void;
  }) => Promise<SubmitDraftOutput>;

  /** Submits a bundle file, signed by its submitter (the selected wallet account). */
  submitBundleFile: (params: {
    bundle: SettlementBundleV1;
    onStep?: (step: SubmitBundleStep) => void;
  }) => Promise<SubmitDraftOutput>;

  /**
   * Takes back a balance handed over for someone else's bundle (`withdrawHandedOverProof`). The
   * proof itself is not revoked.
   */
  withdrawHandedOver: (params: {
    accountPublicKey: string;
    assetId: string;
  }) => Promise<AccountAssetStateRecord>;

  /**
   * Decrypt a settlement leg
   */
  decryptSettlement: (params: {
    settlementId: string;
    legId: number;
    /** Re-read the mediator/auditor decryption bounds from chain (e.g. on a retry). */
    refreshBounds?: boolean;
    /**
     * Called as the last step inside the keyed operation, whether the read succeeds or fails:
     * before a one-operation unlock locks again, so the caller can observe the worker's state.
     */
    atOperationEnd?: () => void;
  }) => Promise<{
    leg: SettlementLegDetails;
    /** The roles from the decryption (`leg.roles`). */
    roles: SettlementRole[];
    decryptedAs: 'participant' | 'mediator' | 'auditor';
  }>;

  /**
   * Decrypt all legs of a settlement with a single password prompt, one leg at a time.
   * Returns results for all legs, including failures and not-involved cases
   */
  decryptAllLegs: (params: {
    settlementId: string;
    onLegDecrypted?: (result: DecryptedLegResult) => void;
    onProgress?: (step: string) => void;
  }) => Promise<DecryptedLegResult[]>;

  /**
   * Affirm settlement as sender
   */
  affirmAsSender: (params: LegActionParams) => Promise<void>;

  /**
   * Affirm settlement as receiver
   */
  affirmAsReceiver: (params: LegActionParams) => Promise<void>;

  /**
   * Affirm settlement as mediator
   */
  affirmAsMediator: (params: MediatorActionParams) => Promise<void>;

  /**
   * Claim assets as receiver
   */
  claimAssets: (params: LegActionParams) => Promise<void>;

  /**
   * Update sender counter after settlement execution
   */
  updateSenderCounter: (params: LegActionParams) => Promise<void>;

  /**
   * Take back the sender's affirmation: on a pending settlement this rejects it, on a rejected
   * one it returns the amount.
   */
  revertSenderAffirmation: (params: LegActionParams) => Promise<void>;

  /**
   * Take back the receiver's affirmation: on a pending settlement this rejects it, on a
   * rejected one it releases the affirmation.
   */
  revertReceiverAffirmation: (params: LegActionParams) => Promise<void>;

  /**
   * Affirm as sender as the settlement's last pending affirmation, executing it at once.
   */
  affirmAndSettleAsSender: (params: LegActionParams) => Promise<void>;

  /**
   * Affirm as receiver as the settlement's last pending affirmation, executing it at once.
   */
  affirmAndSettleAsReceiver: (params: LegActionParams) => Promise<void>;

  /**
   * Query settlement status from chain
   */
  querySettlementStatus: (settlementId: string) => Promise<{
    status: string;
    pendingAffirmations: number;
    pendingFinalizations: number;
  }>;

  /**
   * Query complete settlement details from chain
   * Includes status, legs, affirmations, and memo
   * This data should not be cached as it changes frequently
   */
  querySettlementDetails: (
    settlementId: string,
  ) => Promise<SettlementDetailsChainData>;

  /**
   * Refresh settlements from localStorage
   */
  refreshSettlements: () => void;

  /**
   * Records transfers that a scan with `accountPublicKey`'s key found it is a party to (adds
   * the roles to an existing record; a new record takes the leg's block time as its date).
   * Ignored unless `accountPublicKey` is still the selected key.
   */
  recordDiscoveredTransfers: (
    accountPublicKey: string,
    transfers: {
      settlementId: string;
      roles: SettlementRole[];
      createdAtMs: number;
    }[],
  ) => void;
}
