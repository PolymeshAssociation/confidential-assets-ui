/**
 * useAssetRegistrationCheck Hook
 *
 * Checks if an account is registered for a specific confidential asset
 * (`checkAssetRegistration`).
 */

import { useLatestRequest } from '@/hooks/useLatestRequest';
import type { AssetRegistrationStatus } from '@/services/confidential/accountKeyCheck';
import { checkAssetRegistration } from '@/services/confidential/accountKeyCheck';
import type { ApiPromise } from '@polkadot/api';
import { useCallback, useEffect, useState } from 'react';

interface UseAssetRegistrationCheckReturn {
  isRegistered: boolean;
  isChecking: boolean;
  /** `failed`: the read threw; `idle`: nothing to check. */
  status: AssetRegistrationStatus;
  checkRegistration: () => Promise<void>;
}

/**
 * Hook for checking asset registration status
 *
 * @param polkadotApi - Polkadot API instance
 * @param accountKey - Account public key (with or without 0x prefix); '' checks nothing
 * @param assetId - Asset ID to check registration for
 * @returns Registration status and checking state
 */
export function useAssetRegistrationCheck(
  polkadotApi: ApiPromise | null,
  accountKey: string,
  assetId: string,
): UseAssetRegistrationCheckReturn {
  const [status, setStatus] = useState<AssetRegistrationStatus>('idle');
  const latest = useLatestRequest();

  // A late answer for earlier inputs is dropped.
  const checkRegistration = useCallback(async () => {
    const token = latest.begin();
    await checkAssetRegistration({
      api: polkadotApi,
      accountKey,
      assetId,
      isCurrent: () => latest.isCurrent(token),
      set: setStatus,
    });
  }, [accountKey, assetId, polkadotApi, latest]);

  // Auto-check when inputs change
  useEffect(() => {
    void checkRegistration();
  }, [checkRegistration]);

  return {
    isRegistered: status === 'registered',
    isChecking: status === 'checking',
    status,
    checkRegistration,
  };
}
