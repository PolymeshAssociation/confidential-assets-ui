import type { SubmittableExtrinsic } from '@polkadot/api/types';
import type { EventRecord } from '@polkadot/types/interfaces';
import type { ISubmittableResult } from '@polkadot/types/types';

export const TransactionStatus = {
  Idle: 'Idle',
  Unapproved: 'Unapproved',
  Running: 'Running',
  Succeeded: 'Succeeded',
  Finalized: 'Finalized',
  Failed: 'Failed',
  Rejected: 'Rejected',
  Aborted: 'Aborted',
} as const;

export type TransactionStatus =
  (typeof TransactionStatus)[keyof typeof TransactionStatus];

export interface TransactionState {
  id: string;
  status: TransactionStatus;
  tag: string; // e.g., 'confidentialAssets.registerAccounts'
  txHash?: string;
  blockHash?: string;
  blockNumber?: number;
  txIndex?: number;
  finalizedBlockHash?: string;
  finalizedBlockNumber?: number;
  error?: string;
  events?: EventRecord[]; // Events from the transaction result
}

export interface SubmitTransactionParams {
  tx: SubmittableExtrinsic<'promise', ISubmittableResult>;
  tag: string;
  onStatusChange?: (state: TransactionState) => void;
  /** Called once the wallet signed, before the extrinsic is sent (`signAndWatch`). */
  onSigned?: (info?: SignedInfo) => void;
  /**
   * The account the transaction's proofs were built for (SS58 or `0x` hex). When set, the
   * submitter refuses, before any signature, to sign with another account.
   */
  expectedSigner?: string;
}

/** What the submitter learned when the extrinsic was signed. */
export interface SignedInfo {
  /**
   * The first block at which the signed extrinsic can no longer be included (its mortal era's
   * death). Absent for an immortal extrinsic, a `signRaw` signer, or a local keyring pair.
   */
  mortalUntilBlock?: number;
}

export interface TransactionResult {
  txHash: string;
  blockHash: string;
  blockNumber: number;
  txIndex: number;
  events: EventRecord[]; // Events from finalized transaction
  /**
   * The account that signed the extrinsic (SS58), as `signAndWatch` signed it. Public on chain.
   * Optional so that test fakes need not set it; `signAndWatch` always does.
   */
  signer?: string;
}

/** The submitter a service is given (`TransactionContextValue.submitTransaction` or a bound one). */
export type SubmitTransaction = (
  params: SubmitTransactionParams,
) => Promise<TransactionResult>;
