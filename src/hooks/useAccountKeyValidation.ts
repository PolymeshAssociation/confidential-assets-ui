/**
 * useAccountKeyValidation Hook
 *
 * Shared validation logic for account public keys across settlement modals.
 * Validates hex format and fetches encryption keys from chain (`checkAccountKey`).
 */

import { useLatestRequest } from '@/hooks/useLatestRequest';
import type {
  AccountKeyMessages,
  AccountKeyState,
} from '@/services/confidential/accountKeyCheck';
import { checkAccountKey } from '@/services/confidential/accountKeyCheck';
import type { ApiPromise } from '@polkadot/api';
import { useEffect, useState } from 'react';

export interface UseAccountKeyValidationReturn extends AccountKeyState {
  accountKey: string;
  setAccountKey: (key: string) => void;
  clearError: () => void;
}

/** The lines for an account the dialog doesn't name. */
export const ACCOUNT_KEY_MESSAGES: AccountKeyMessages = {
  notRegistered: 'Account is not registered on-chain',
  failed: 'Failed to validate account',
};

const IDLE: AccountKeyState = {
  encryptionKey: '',
  isValidating: false,
  error: '',
};

/**
 * Hook for validating account public keys and fetching encryption keys
 *
 * @param polkadotApi - Polkadot API instance
 * @param messages - The not-registered and failed lines (default: the account's)
 * @returns Account validation state and setters
 */
export function useAccountKeyValidation(
  polkadotApi: ApiPromise | null,
  messages: AccountKeyMessages = ACCOUNT_KEY_MESSAGES,
): UseAccountKeyValidationReturn {
  const [accountKey, setAccountKey] = useState('');
  const [state, setState] = useState<AccountKeyState>(IDLE);
  const latest = useLatestRequest();
  const { notRegistered, failed } = messages;

  // Validate account key and fetch encryption key from chain. A late answer for an earlier key
  // is dropped.
  useEffect(() => {
    const token = latest.begin();
    void checkAccountKey({
      api: polkadotApi,
      accountKey,
      messages: { notRegistered, failed },
      isCurrent: () => latest.isCurrent(token),
      set: setState,
    });
  }, [accountKey, polkadotApi, latest, notRegistered, failed]);

  const clearError = () => setState((s) => ({ ...s, error: '' }));

  return {
    accountKey,
    setAccountKey,
    ...state,
    clearError,
  };
}
