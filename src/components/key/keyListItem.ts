import type { ConfidentialKey } from '@/context/confidential-key/types';
import type {
  IdentityRoleClaims,
  RoleRequirements,
} from '@/services/confidential/roleClaims';
import type { RoleLookup } from '@/types/lookup';

/** One key of the Keys page, with what both views (cards and table) show about it. */
export interface KeyListItem {
  key: ConfidentialKey;
  /** The selected key. */
  selected: boolean;
  /** Selected and kept unlocked: "Unlocked" and the lock action. */
  unlocked: boolean;
  /** A demo key refused on this network. */
  refused: boolean;
  /** The network's auditor and mediator requirements; null when no role is gated. */
  roleRequirements: RoleRequirements | null;
  /** The role claims of the identity the key is registered to. */
  roleLookup: RoleLookup<IdentityRoleClaims> | undefined;
}

/** What a key's actions and a click on it do. */
export interface KeyListHandlers {
  /** Select a key (never called for a legacy key or the selected one). */
  select: (key: ConfidentialKey) => void;
  lock: () => void;
  exportKey: (key: ConfidentialKey) => void;
  rename: (key: ConfidentialKey) => void;
  changePassword: (key: ConfidentialKey) => void;
  delete: (key: ConfidentialKey) => void;
  addAccount: (key: ConfidentialKey) => void;
}

/** The row or card is clickable: a usable key that is not selected yet. */
export function selectable(item: KeyListItem): boolean {
  return !item.key.legacy && !item.selected;
}

/** Legacy keys are dimmed. */
export const LEGACY_OPACITY = 0.75;
