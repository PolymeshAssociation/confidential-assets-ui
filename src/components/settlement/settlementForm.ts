/**
 * Settlement form helpers (pure): exact leg amounts and the asset state guard.
 */

import { frozenPickReason } from '@/components/asset-admin/assetAdminView';
import { accountStateMessage } from '@/services/confidential/helpers';
import type { FreezeOrigin } from '@/services/confidential/setAssetFrozen';
import type { AccountStateStatus, AssetDetails } from '@/types/asset';
import { getErrorMessage } from '@/utils/error';
import { formatAmount, parseAmount } from '@/utils/tokenAmount';

/** Balances are u64 on chain. */
export const MAX_LEG_AMOUNT = 2n ** 64n - 1n;

export interface LegAmountCheck {
  /** The amount in the asset's smallest unit, when valid. */
  value?: bigint;
  /** Why the amount can't be used. */
  error?: string;
}

/**
 * Parses a leg amount exactly (`parseAmount`, no floats). Zero is a valid leg amount, and a
 * trailing dot ("1.") reads as a whole number. Empty input gives neither a value nor an error.
 *
 * @param available - The sender's balance (smallest unit) when the user is the sender:
 *   the amount must not exceed it
 */
export function checkLegAmount(
  input: string,
  decimals: number,
  available?: string | bigint | null,
): LegAmountCheck {
  if (input.trim() === '') return {};
  let value: bigint;
  try {
    value = parseAmount(input, decimals);
  } catch (err) {
    return { error: getErrorMessage(err) };
  }
  if (value > MAX_LEG_AMOUNT) {
    return { error: 'The amount is larger than the chain allows' };
  }
  if (available !== undefined && available !== null) {
    const balance = BigInt(available);
    if (value > balance) {
      return {
        error: `Insufficient balance. Available: ${formatAmount(balance, decimals)}`,
      };
    }
  }
  return { value };
}

/** Keeps only digits and one dot, so the user can type "1." on the way to "1.5". */
export function sanitizeAmountInput(input: string): string {
  const cleaned = input.replace(/[^\d.]/g, '');
  const dot = cleaned.indexOf('.');
  return dot === -1
    ? cleaned
    : cleaned.slice(0, dot + 1) + cleaned.slice(dot + 1).replace(/\./g, '');
}

/** Registered assets whose local state can be spent (`stateStatus === 'ok'`). */
export function spendableAssets(
  assets: readonly AssetDetails[],
): AssetDetails[] {
  return assets.filter((a) => a.stateStatus === 'ok');
}

/**
 * An asset picker option. A frozen asset stays listed, disabled and labelled "(frozen)": a new
 * transfer of it can't be built (`frozenPickReason`).
 */
export function assetPickOption(
  asset: Pick<AssetDetails, 'assetId' | 'name' | 'symbol'>,
  frozenBy: FreezeOrigin | null | undefined,
): { value: string; label: string; disabled: boolean } {
  const label = asset.name
    ? `${asset.name} (${asset.symbol || asset.assetId})`
    : `Asset ${asset.assetId}`;
  const frozen = frozenPickReason(frozenBy) !== undefined;
  return {
    value: asset.assetId,
    label: frozen ? `${label} (frozen)` : label,
    disabled: frozen,
  };
}

/** Shown when the account has no local state for a leg's asset at all. */
export const NOT_REGISTERED_HERE_MESSAGE =
  'This account is not registered for this asset on this device.';

/** Shown while another action is using the account's state for this asset. */
export const STATE_IN_USE_MESSAGE =
  'Another action on this asset is in progress. Wait for it to finish.';

/**
 * Why an action that spends the account's state for this asset (send, affirm, claim, revert,
 * counter update) is disabled, or `undefined` if it can run. `locked`: another action holds
 * the state (`useStateLocks`).
 */
export function stateActionBlockReason(
  stateStatus: AccountStateStatus | undefined,
  locked = false,
): string | undefined {
  if (locked) return STATE_IN_USE_MESSAGE;
  if (stateStatus === 'ok') return undefined;
  if (stateStatus === undefined) return NOT_REGISTERED_HERE_MESSAGE;
  return accountStateMessage(stateStatus) ?? NOT_REGISTERED_HERE_MESSAGE;
}
