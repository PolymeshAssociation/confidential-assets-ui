import type {
  SubmitTransactionParams,
  TransactionResult,
  TransactionState,
} from '@/services/transaction/types';

export interface TransactionContextValue {
  transactions: Map<string, TransactionState>;
  submitTransaction: (
    params: SubmitTransactionParams,
  ) => Promise<TransactionResult>;
  /**
   * `submitTransaction` bound to the account selected now (`bindToSigner`). Call it when a flow
   * starts, before any proof: a switch of the wallet's account before the flow submits then
   * gives `SignerChangedError` ("Nothing sent") instead of a transaction signed as another
   * account.
   */
  bindSigner: () => (
    params: SubmitTransactionParams,
  ) => Promise<TransactionResult>;
  getTransaction: (id: string) => TransactionState | undefined;
  clearTransaction: (id: string) => void;
}
