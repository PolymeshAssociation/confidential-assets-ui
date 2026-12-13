/**
 * User copy for a refused asset administration call (`setAssetFrozen`, `updateAssetKeys`).
 * Pure. Matched on the dispatch error's decoded name (`AssetAdminRefusedError.dispatchError`),
 * never on a message.
 */

import { AssetAdminRefusedError } from '@/services/confidential/assetAdminErrors';
import { MissingRoleClaimError } from '@/services/confidential/createAsset';
import {
  AssetKeysChangedError,
  UPDATE_KEYS_MISSING_ROLE_CLAIM_MESSAGE,
} from '@/services/confidential/updateAssetKeys';
import { SignerChangedError } from '@/services/transaction/expectedSigner';
import { chainErrorMessage, getErrorMessage } from '@/utils/error';

export { UPDATE_KEYS_MISSING_ROLE_CLAIM_MESSAGE };

export type AssetAdminAction = 'freeze' | 'unfreeze' | 'updateKeys';

export interface AssetAdminNotice {
  message: string;
  /** `reload`: the modal reads the asset again (the refusal says its state changed). */
  effect: 'none' | 'reload';
}

const NOTHING_CHANGED = 'Nothing changed; the fee was paid.';

const ALL: readonly AssetAdminAction[] = ['freeze', 'unfreeze', 'updateKeys'];
const FREEZE: readonly AssetAdminAction[] = ['freeze', 'unfreeze'];
const KEYS: readonly AssetAdminAction[] = ['updateKeys'];

const REFUSALS: Record<
  string,
  {
    actions: readonly AssetAdminAction[];
    message: string;
    effect: AssetAdminNotice['effect'];
  }
> = {
  NotAssetOwner: {
    actions: ALL,
    message: "The signing account's identity does not own this asset.",
    effect: 'none',
  },
  AssetMissing: {
    actions: ALL,
    message: 'The chain has no asset with this ID.',
    effect: 'reload',
  },
  AssetFrozenByRoot: {
    actions: FREEZE,
    message:
      'The network (Root) froze this asset, and only Root can change that.',
    effect: 'reload',
  },
  AssetStateInvalid: {
    actions: ALL,
    message: "The chain could not build the asset's new state.",
    effect: 'none',
  },
  NoAuditorsOrMediators: {
    actions: KEYS,
    message: 'An asset needs at least one auditor or mediator.',
    effect: 'none',
  },
  EncryptionKeyMissing: {
    actions: KEYS,
    message:
      "An auditor's or mediator's encryption key is not registered on chain.",
    effect: 'none',
  },
  AccountMissing: {
    actions: KEYS,
    message: "A mediator's account is not registered on chain.",
    effect: 'none',
  },
  EncryptionKeyNotShared: {
    actions: KEYS,
    message:
      "A mediator's encryption key is neither its account's own key nor a key shared with it.",
    effect: 'none',
  },
  MissingRequiredClaim: {
    actions: KEYS,
    message: UPDATE_KEYS_MISSING_ROLE_CLAIM_MESSAGE,
    effect: 'reload',
  },
};

/**
 * The notice for `action` refused with the dispatch error `name`.
 * @param fallback - shown for a name with no copy of its own
 */
export function assetAdminRefusalNotice(
  action: AssetAdminAction,
  name: string,
  fallback: string,
): AssetAdminNotice {
  const known = Object.prototype.hasOwnProperty.call(REFUSALS, name)
    ? REFUSALS[name]
    : undefined;
  if (known && known.actions.includes(action)) {
    return {
      message: `${known.message} ${NOTHING_CHANGED}`,
      effect: known.effect,
    };
  }
  return {
    message: `${chainErrorMessage(name) ?? fallback} ${NOTHING_CHANGED}`,
    effect: 'none',
  };
}

/**
 * The outcome of an asset administration transaction is unknown (it may still land). Its
 * message is `unknownOutcomeText`, with what the chain held when it was read again.
 */
export class AssetAdminOutcomeUnknownError extends Error {
  readonly cause: unknown;

  constructor(message: string, cause: unknown) {
    super(message);
    this.name = 'AssetAdminOutcomeUnknownError';
    this.cause = cause;
  }
}

/** How a failed asset administration call is shown: in the notification and in the modal. */
export interface AssetAdminFailure {
  title: string;
  message: string;
  color: 'red' | 'yellow';
  effect: AssetAdminNotice['effect'];
}

/** The failure to show for `err`, thrown by `setAssetFrozen` or `updateAssetKeys`. */
export function assetAdminFailure(
  action: AssetAdminAction,
  err: unknown,
): AssetAdminFailure {
  if (err instanceof AssetAdminRefusedError) {
    const notice = assetAdminRefusalNotice(
      action,
      err.dispatchError,
      getErrorMessage(err.cause),
    );
    return { title: 'Refused by the chain', color: 'red', ...notice };
  }
  if (err instanceof MissingRoleClaimError) {
    return {
      title: 'Missing role claim',
      message: `${err.message} ${NOTHING_CHANGED}`,
      color: 'red',
      effect: 'reload',
    };
  }
  if (err instanceof AssetKeysChangedError) {
    return {
      title: 'Keys changed on chain',
      message:
        "This asset's keys changed on chain after you opened this form. Reload to start from the current keys. Nothing was submitted and no fee was paid.",
      color: 'yellow',
      effect: 'reload',
    };
  }
  if (err instanceof AssetAdminOutcomeUnknownError) {
    return {
      title: 'Outcome unknown',
      message: err.message,
      color: 'yellow',
      effect: 'reload',
    };
  }
  if (err instanceof SignerChangedError) {
    return {
      title: 'Nothing sent',
      message: err.message,
      color: 'yellow',
      effect: 'none',
    };
  }
  return {
    title:
      action === 'updateKeys' ? 'Key change failed' : 'Freeze change failed',
    message: getErrorMessage(err),
    color: 'red',
    effect: 'none',
  };
}
