import { TransactionNotification } from '@/components';
import { useModal } from '@/hooks/useModal';
import { usePolymesh } from '@/hooks/usePolymesh';
import {
  assertExpectedSigner,
  bindToSigner,
} from '@/services/transaction/expectedSigner';
import { isTransactionError } from '@/services/transaction/outcome';
import { signAndWatch } from '@/services/transaction/submit';
import type {
  SubmitTransactionParams,
  TransactionResult,
  TransactionState,
  TransactionStatus,
} from '@/services/transaction/types';
import { TransactionStatus as Status } from '@/services/transaction/types';
import { getErrorMessage } from '@/utils/error';
import { notifications } from '@mantine/notifications';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { TransactionContext } from './TransactionContext';

export function TransactionProvider({ children }: { children: ReactNode }) {
  const { selectedAccount, signingManager, polkadotApi } = usePolymesh();
  // The account selected now, read when a transaction is submitted: a caller that started
  // before the wallet's account changed (proofs take a while) must not sign as the old one.
  const selectedAccountRef = useRef(selectedAccount);
  useEffect(() => {
    selectedAccountRef.current = selectedAccount;
  }, [selectedAccount]);
  const { openWalletModal, openKeySelectionModal } = useModal();
  const [transactions, setTransactions] = useState<
    Map<string, TransactionState>
  >(new Map());

  const updateTransaction = useCallback(
    (id: string, updates: Partial<TransactionState>) => {
      setTransactions((prev) => {
        const newMap = new Map(prev);
        const existing = newMap.get(id);
        if (existing) {
          newMap.set(id, { ...existing, ...updates });
        }
        return newMap;
      });
    },
    [],
  );

  const submitTransaction = useCallback(
    async (params: SubmitTransactionParams): Promise<TransactionResult> => {
      const { tx, tag, onStatusChange, onSigned, expectedSigner } = params;
      const selectedAccount = selectedAccountRef.current;

      if (!signingManager) {
        openWalletModal();
        throw new Error('Please connect your wallet');
      }

      if (!selectedAccount) {
        openKeySelectionModal();
        throw new Error('Please select a signing key');
      }

      if (!polkadotApi) {
        throw new Error('Polkadot API not available');
      }

      // Proofs bound to a signer (an instant settlement bundle): never sign them as another
      // account. A plain error here means "never sent", so nothing is paid.
      assertExpectedSigner(expectedSigner, selectedAccount.address);

      // Generate transaction ID
      const txId = `${tag}-${Date.now()}`;

      // Initialize transaction state
      const initialState: TransactionState = {
        id: txId,
        status: Status.Idle,
        tag,
      };

      setTransactions((prev) => new Map(prev).set(txId, initialState));

      // Update to Unapproved - waiting for signature
      const updateStatus = (
        status: TransactionStatus,
        additionalData: Partial<TransactionState> = {},
      ) => {
        const newState: TransactionState = {
          ...initialState,
          status,
          ...additionalData,
        };
        updateTransaction(txId, newState);
        onStatusChange?.(newState);
        return newState;
      };

      updateStatus(Status.Unapproved);

      // Show notification for signing
      const notificationId = notifications.show({
        title: 'Transaction',
        message: 'Please sign transaction in wallet',
        color: 'blue',
        autoClose: false,
        loading: true,
      });

      try {
        const externalSigner = signingManager.getExternalSigner();
        const result = await signAndWatch({
          tx,
          polkadotApi,
          account: selectedAccount.address,
          signer: externalSigner,
          onSigned,
          onReady: (txHash) => {
            updateStatus(Status.Running, { txHash });
            notifications.update({
              id: notificationId,
              title: 'Transaction submitted',
              message: `Transaction hash: ${txHash.substring(0, 10)}...`,
              color: 'blue',
              autoClose: false,
              loading: true,
            });
          },
          onInBlock: ({
            txHash,
            blockHash,
            blockNumber,
            txIndex,
            events,
            error,
          }) => {
            if (error === undefined) {
              updateStatus(Status.Succeeded, {
                txHash,
                blockHash,
                blockNumber,
                txIndex,
                events,
              });
              notifications.update({
                id: notificationId,
                title: 'Transaction in block',
                message: (
                  <TransactionNotification
                    tag={tag}
                    txHash={txHash}
                    blockNumber={blockNumber}
                    blockHash={blockHash}
                    txIndex={txIndex}
                  />
                ),
                color: 'blue',
                autoClose: false,
                loading: true,
              });
            } else {
              updateStatus(Status.Failed, {
                txHash,
                blockHash,
                blockNumber,
                txIndex,
                error,
              });
              notifications.update({
                id: notificationId,
                title: 'Transaction failed',
                message: (
                  <TransactionNotification
                    tag={tag}
                    txHash={txHash}
                    blockNumber={blockNumber}
                    blockHash={blockHash}
                    txIndex={txIndex}
                    error={error || 'Transaction failed on-chain'}
                  />
                ),
                color: 'red',
                autoClose: false,
                loading: false,
              });
            }
          },
        });

        updateStatus(Status.Finalized, {
          txHash: result.txHash,
          blockNumber: result.blockNumber,
          txIndex: result.txIndex,
          events: result.events,
          finalizedBlockHash: result.blockHash,
          finalizedBlockNumber: result.blockNumber,
        });
        notifications.update({
          id: notificationId,
          title: 'Transaction finalized',
          message: (
            <TransactionNotification
              tag={tag}
              txHash={result.txHash}
              blockNumber={result.blockNumber}
              blockHash={result.blockHash}
              txIndex={result.txIndex}
            />
          ),
          color: 'green',
          // Closes by itself: Mantine shows at most 5 notifications (the default `limit`) and
          // queues the rest, so persistent "Finalized" toasts hid each operation's own result
          // toast.
          autoClose: 10_000,
          loading: false,
        });
        return result;
      } catch (err) {
        const submission = isTransactionError(err) ? err.submission : undefined;

        if (submission?.stage === 'included') {
          // Failed in a block: status and notification were set in onInBlock.
          throw err;
        }

        const message = getErrorMessage(err);
        if (submission?.stage === 'notSent' && submission.userRejected) {
          updateStatus(Status.Rejected, { error: message });
          notifications.hide(notificationId);
          notifications.show({
            title: 'Transaction rejected',
            message: 'You rejected the transaction',
            color: 'orange',
            autoClose: 3000,
          });
        } else if (submission?.stage === 'lost') {
          updateStatus(Status.Aborted, { error: message });
          notifications.update({
            id: notificationId,
            title: 'Transaction outcome unknown',
            message: `${message}. It may still land, so nothing was undone. If it spends a saved account state, that state is checked against the chain automatically.`,
            color: 'yellow',
            autoClose: false,
            loading: false,
          });
        } else {
          updateStatus(Status.Failed, { error: message });
          notifications.update({
            id: notificationId,
            title: 'Transaction error',
            message: message || 'Failed to submit transaction',
            color: 'red',
            autoClose: false,
            loading: false,
          });
        }
        throw err;
      }
    },
    [
      signingManager,
      polkadotApi,
      updateTransaction,
      openWalletModal,
      openKeySelectionModal,
    ],
  );

  const getTransaction = useCallback(
    (id: string): TransactionState | undefined => {
      return transactions.get(id);
    },
    [transactions],
  );

  const clearTransaction = useCallback((id: string) => {
    setTransactions((prev) => {
      const newMap = new Map(prev);
      newMap.delete(id);
      return newMap;
    });
  }, []);

  const bindSigner = useCallback(
    () => bindToSigner(submitTransaction, selectedAccountRef.current?.address),
    [submitTransaction],
  );

  const value = {
    transactions,
    submitTransaction,
    bindSigner,
    getTransaction,
    clearTransaction,
  };

  return (
    <TransactionContext.Provider value={value}>
      {children}
    </TransactionContext.Provider>
  );
}
