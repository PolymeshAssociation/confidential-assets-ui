/** The failure notices of `createAsset`, `registerAsset` and `mintAsset`. */

import { failureNotice, type FailureNotice } from '@/context/failureNotice';
import { MissingRoleClaimError } from '@/services/confidential/createAsset';
import {
  AlreadyRegisteredOnChainError,
  StateAlreadySavedError,
} from '@/services/confidential/registerAsset';
import { StateInUseError } from '@/services/confidential/stateLock';
import { getErrorMessage } from '@/utils/error';

export type AssetOperation = 'create' | 'register' | 'mint';

/** The notice of a failed asset operation. Red is a failure the provider logs. */
export function assetFailureNotice(
  operation: AssetOperation,
  err: unknown,
): FailureNotice {
  switch (operation) {
    case 'create':
      // No unknown outcome and no account state: every other failure is red.
      return failureNotice(err, {
        failureTitle: 'Asset creation failed',
        unknownTitle: null,
        notYet: [],
        extra: (e) =>
          e instanceof MissingRoleClaimError
            ? {
                title: 'Missing role claim',
                message: getErrorMessage(e),
                color: 'red',
              }
            : undefined,
      });
    case 'register':
      // A registration spends no state: only "in use" and "already saved" are "not yet".
      return failureNotice(err, {
        failureTitle: 'Registration failed',
        unknownTitle: 'Registration outcome unknown',
        notYet: [StateInUseError, StateAlreadySavedError],
        extra: (e) =>
          e instanceof AlreadyRegisteredOnChainError
            ? {
                title: 'Already registered on chain',
                message: getErrorMessage(e),
                color: 'blue',
                autoClose: 8000,
              }
            : undefined,
      });
    case 'mint':
      return failureNotice(err, {
        failureTitle: 'Minting failed',
        unknownTitle: 'Mint outcome unknown',
      });
  }
}
