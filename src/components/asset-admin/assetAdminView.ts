/**
 * User copy and display decisions for asset administration: freezing an asset and changing its
 * auditors and mediators. Pure, so every case is unit-tested; the components only lay these out.
 *
 * A freeze is enforced through the asset tree for transfers that hide their asset (every
 * transfer this app builds): the library refuses to build a proof on a frozen asset leaf, and a
 * proof built on a root from before the freeze is accepted until that root is older than
 * `maxAssetCurveTreeRootAge` (`{window}` below, read from the chain).
 */

import type { AccessControlValues } from '@/components/CreateAssetModal/types';
import type {
  AssetKeySet,
  KeySetDiff,
} from '@/services/confidential/assetKeys';
import type { FreezeOrigin } from '@/services/confidential/setAssetFrozen';
import { exactDuration } from '@/utils/formatDuration';
import { plural } from '@/utils/formatText';
import { normalizeHexKey } from '@/utils/hex';

/** True when `accountIdentity` is the asset's owner (hex compared case-insensitively). */
export function isAssetOwner(
  accountIdentity: string | null | undefined,
  ownerDid: string,
): boolean {
  if (!accountIdentity || !ownerDid) return false;
  return normalizeHexKey(accountIdentity) === normalizeHexKey(ownerDid);
}

export interface FreezeBadge {
  label: 'Frozen';
  color: 'blue';
  tooltip: string;
}

/** How long a proof on a pre-freeze root stays usable; vague when the constant is not read. */
function preFreezeWindow(rootMaxAgeMs: number | null): string {
  return rootMaxAgeMs === null
    ? 'for a limited time'
    : `for up to ${exactDuration(rootMaxAgeMs)}`;
}

/**
 * The "Frozen" badge; null unless frozen (also while not known). `rootMaxAgeMs`:
 * `maxAssetCurveTreeRootAge`, null when not read.
 */
export function freezeBadge(
  frozenBy: FreezeOrigin | null | undefined,
  rootMaxAgeMs: number | null = null,
): FreezeBadge | null {
  const tail = `A transfer proof built before the freeze can still be used ${preFreezeWindow(rootMaxAgeMs)}.`;
  if (frozenBy === 'Issuer') {
    return {
      label: 'Frozen',
      color: 'blue',
      tooltip: `Frozen by the issuer: no new transfer of this asset can be built until it is unfrozen. ${tail}`,
    };
  }
  if (frozenBy === 'Root') {
    return {
      label: 'Frozen',
      color: 'blue',
      tooltip: `Frozen by the network (Root): no new transfer of this asset can be built until Root unfreezes it. ${tail}`,
    };
  }
  return null;
}

/** The effects of a freeze, shared by the status block and the confirm modal. */
export function freezeEffectLines(rootMaxAgeMs: number): string[] {
  return [
    'No new transfer of this asset can be built on the current asset tree. Transfers created before the freeze are not stopped: they can still be affirmed, settled and claimed.',
    `Transfers hide which asset they move, so the chain enforces a freeze through the asset tree. A transfer proof built on a tree root from before the freeze is still accepted for up to ${exactDuration(rootMaxAgeMs)} after the freeze.`,
    'Minting, registering for the asset and changing its auditors and mediators still work.',
  ];
}

/** The status block of a frozen asset. */
export function freezeStatusLines(
  frozenBy: FreezeOrigin,
  rootMaxAgeMs: number,
): string[] {
  const opening =
    frozenBy === 'Root'
      ? 'Frozen by the network (Root). Only Root can unfreeze it; the issuer cannot.'
      : 'Frozen by the issuer.';
  return [opening, ...freezeEffectLines(rootMaxAgeMs)];
}

/** The freeze row of the Administration block: a button, or why there is none. */
export type FreezeControl =
  | { kind: 'freeze' }
  | { kind: 'unfreeze' }
  | { kind: 'rootFrozen'; reason: string }
  | { kind: 'unknown'; reason: string }
  | { kind: 'noAccount'; reason: string };

export const NO_SIGNER_TEXT =
  'Select a wallet account of the owner identity to sign.';
export const FREEZE_UNKNOWN_TEXT =
  'Could not read whether this asset is frozen.';
export const ROOT_FROZEN_TEXT =
  'Frozen by the network (Root). Only Root can change this.';

export function freezeControl(args: {
  frozenBy: FreezeOrigin | null | undefined;
  hasSigner: boolean;
}): FreezeControl {
  const { frozenBy, hasSigner } = args;
  if (frozenBy === undefined) {
    return { kind: 'unknown', reason: FREEZE_UNKNOWN_TEXT };
  }
  if (frozenBy === 'Root') {
    return { kind: 'rootFrozen', reason: ROOT_FROZEN_TEXT };
  }
  if (!hasSigner) return { kind: 'noAccount', reason: NO_SIGNER_TEXT };
  return frozenBy === 'Issuer' ? { kind: 'unfreeze' } : { kind: 'freeze' };
}

/** The transfers row's state text. */
export function freezeStateText(
  frozenBy: FreezeOrigin | null | undefined,
): string {
  if (frozenBy === undefined) return 'Unknown';
  if (frozenBy === 'Issuer') return 'Frozen by you';
  if (frozenBy === 'Root') return 'Frozen by the network';
  return 'Open';
}

/** The confirm modal of a freeze (`frozen: true`) or an unfreeze. */
export function freezeConfirmCopy(
  frozen: boolean,
  assetName: string,
  rootMaxAgeMs: number,
): { title: string; lines: string[]; confirm: string } {
  if (frozen) {
    return {
      title: `Freeze transfers of ${assetName}?`,
      lines: [
        ...freezeEffectLines(rootMaxAgeMs),
        'Balances are not changed and no account is frozen.',
      ],
      confirm: 'Freeze transfers',
    };
  }
  return {
    title: `Unfreeze transfers of ${assetName}?`,
    lines: [
      'New transfers of this asset can be created again as soon as this is in a block. Nothing else changes.',
    ],
    confirm: 'Unfreeze transfers',
  };
}

export const FROZEN_PICK_REASON =
  "This asset is frozen: this app can't build a new transfer of it until it is unfrozen.";

/** Why an asset picker option is disabled; undefined unless frozen. */
export function frozenPickReason(
  frozenBy: FreezeOrigin | null | undefined,
): string | undefined {
  return frozenBy === 'Issuer' || frozenBy === 'Root'
    ? FROZEN_PICK_REASON
    : undefined;
}

export const MINT_FROZEN_TEXT =
  "This asset is frozen. Minting still works; the new tokens can't be sent in a new transfer until it is unfrozen.";

export const LEG_FROZEN_TEXT =
  'This asset was frozen after the transfer was created. A freeze does not stop an existing transfer.';

export const ASSET_ADMIN_PUBLIC_TEXT =
  'Freezing and key changes are public: anyone can see that this asset is frozen, whether its issuer or the network froze it, and the full list of its auditor and mediator keys. Amounts, balances and which transfers move this asset stay hidden.';

export const KEY_CHANGE_INTRO =
  "This replaces the asset's whole list of auditors and mediators. The chain checks every key in the new list, including the ones you keep. It does not check your own asset creator role again.";

export const SHARED_KEY_TEXT =
  "This asset uses a shared mediator key. This app can't edit such a key set: it would have to name the shared key for its mediator, and it can't tell which mediator it belongs to.";

export const NOTHING_CHANGED_TEXT = 'Nothing changed.';

/**
 * The form values of a key set: an auditor or mediator key that is one of the local keys goes
 * into the `selected…` list (as the local key spells it), any other into the manual list.
 */
export function keySetToForm(
  keySet: Pick<AssetKeySet, 'auditors' | 'mediators'>,
  localKeys: readonly { encryptionPublicKey: string }[],
): AccessControlValues {
  const local = new Map(
    localKeys.map((k) => [
      normalizeHexKey(k.encryptionPublicKey),
      k.encryptionPublicKey,
    ]),
  );
  const split = (keys: readonly string[]) => {
    const selected: string[] = [];
    const manual: string[] = [];
    for (const key of keys) {
      const mine = local.get(normalizeHexKey(key));
      if (mine !== undefined) selected.push(mine);
      else manual.push(key);
    }
    return { selected, manual };
  };
  const auditors = split(keySet.auditors);
  const mediators = split(keySet.mediators.map((m) => m.encryptionKey));
  return {
    selectedAuditorKeys: auditors.selected,
    auditors: auditors.manual,
    selectedMediatorKeys: mediators.selected,
    mediators: mediators.manual,
  };
}

/** What a key change does to transfers and readers: one line per non-empty group, then two. */
export function keyChangeLines(
  diff: KeySetDiff,
  rootMaxAgeMs: number,
): string[] {
  const lines: string[] = [];
  if (diff.auditors.removed.length > 0) {
    lines.push(
      "A removed auditor keeps access to transfers created while it was named. It can't read transfers created after the change.",
    );
  }
  if (diff.mediators.removed.length > 0) {
    lines.push(
      'A removed mediator is still needed for transfers created while it was named: they wait for its decision, and it can still give it.',
    );
  }
  if (diff.auditors.added.length + diff.mediators.added.length > 0) {
    lines.push(
      'A new auditor or mediator can read only transfers created after the change. A new mediator must accept each of them.',
    );
  }
  lines.push(
    `A transfer proof built on a tree root from before the change still uses the old keys. The chain accepts such a proof for up to ${exactDuration(rootMaxAgeMs)} after the change.`,
    'Balances and account states are not changed. If the asset is frozen, it stays frozen.',
  );
  return lines;
}

/** Why "Change keys" is disabled, the first that applies; undefined when it is not. */
export function updateKeysBlockReason(args: {
  diff: KeySetDiff;
  usesSharedKey: boolean;
  hasSigner: boolean;
  roleReason: string | undefined;
}): string | undefined {
  if (args.usesSharedKey) return SHARED_KEY_TEXT;
  if (!args.hasSigner) return NO_SIGNER_TEXT;
  if (!args.diff.changed) return NOTHING_CHANGED_TEXT;
  return args.roleReason;
}

/** The chain's state as `unknownOutcomeText` names it. */
export function freezeNowText(frozenBy: FreezeOrigin | null): string {
  if (frozenBy === 'Issuer') return 'the asset is frozen by the issuer';
  if (frozenBy === 'Root') return 'the asset is frozen by the network (Root)';
  return 'the asset is not frozen';
}

/** The keys as `unknownOutcomeText` names them. */
export function keySetNowText(
  keySet: Pick<AssetKeySet, 'auditors' | 'mediators'>,
): string {
  return `the asset has ${plural(keySet.auditors.length, 'auditor')} and ${plural(keySet.mediators.length, 'mediator')}`;
}

/**
 * The notice of a transaction whose outcome is unknown, with what the chain holds now.
 * @param now - e.g. `freezeNowText(...)` or `keySetNowText(...)`
 */
export function unknownOutcomeText(
  action: 'freeze' | 'unfreeze' | 'updateKeys',
  now: string,
): string {
  void action; // The same sentence for each action; `now` says what was read.
  return `The outcome of this transaction is unknown: it may still be included. The chain now shows: ${now}. Check again before repeating it.`;
}
