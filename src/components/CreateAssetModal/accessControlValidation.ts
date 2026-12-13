/**
 * Validation of the auditor and mediator fields, shared by Create Asset and the asset key
 * change form: the chain's limits (pure), then the manually entered keys (format, duplicates,
 * registered on chain).
 */

import type { ChainLimits } from '@/hooks/useChainLimits';
import { validateEncryptionKeys } from '@/utils/assetValidation';
import { plural } from '@/utils/formatText';
import type { ApiPromise } from '@polkadot/api';
import type { AccessControlValues } from './types';

/**
 * The first limit the values break, as a form error: at least one auditor or mediator, the
 * per-role maximums and the combined maximum. Empty when none. Pure.
 */
export function accessControlLimitErrors(
  values: AccessControlValues,
  limits: ChainLimits,
): Record<string, string> {
  const { maxAuditors, maxMediators, maxEncryptionKeys } = limits;
  const totalAuditors =
    values.selectedAuditorKeys.length + values.auditors.length;
  const totalMediators =
    values.selectedMediatorKeys.length + values.mediators.length;

  // At least one auditor OR mediator
  if (totalAuditors === 0 && totalMediators === 0) {
    return { auditors: 'At least one auditor or mediator is required' };
  }
  // Individual maximums from chain constants
  if (totalAuditors > maxAuditors) {
    return {
      auditors: `Maximum ${plural(maxAuditors, 'auditor')} allowed`,
    };
  }
  if (totalMediators > maxMediators) {
    return {
      mediators: `Maximum ${plural(maxMediators, 'mediator')} allowed`,
    };
  }
  // Combined encryption key limit
  if (totalAuditors + totalMediators > maxEncryptionKeys) {
    return {
      auditors: `Combined auditors and mediators cannot exceed ${maxEncryptionKeys} (chain limit)`,
    };
  }
  return {};
}

/**
 * Checks the manually entered keys (format, duplicates across manual and picked keys, and
 * registered on chain), setting a field error on each bad one.
 * @returns true when every key is valid
 */
export async function validateManualKeys(
  values: AccessControlValues,
  setFieldError: (field: string, error: string) => void,
  polkadotApi: ApiPromise | null | undefined,
): Promise<boolean> {
  if (!polkadotApi) return true;
  try {
    const allAuditors = [...values.selectedAuditorKeys, ...values.auditors];
    const allMediators = [...values.selectedMediatorKeys, ...values.mediators];
    const mediatorErrors = await validateEncryptionKeys(
      values.mediators,
      allMediators,
      'mediators',
      setFieldError,
      polkadotApi,
    );
    const auditorErrors = await validateEncryptionKeys(
      values.auditors,
      allAuditors,
      'auditors',
      setFieldError,
      polkadotApi,
    );
    return !mediatorErrors && !auditorErrors;
  } catch (error) {
    console.error('Validation error:', error);
    return false;
  }
}
