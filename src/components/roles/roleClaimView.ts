/**
 * User copy and display decisions for role requirements and role claims. Pure, so every case is
 * unit-tested; the components only lay these out.
 */

import type {
  AssetRoleClaims,
  AssetRoleRow,
  RequiredClaimView,
  RoleClaimStatus,
  RoleKind,
  RoleRequirement,
} from '@/services/confidential/roleClaims';
import { refuses } from '@/services/confidential/roleClaims';
import type { RoleLookup } from '@/types/lookup';
import { formatDateTime } from '@/utils/formatDate';
import { shortenHex } from '@/utils/shortenHex';

export const EXPIRES_SOON_MS = 7 * 24 * 60 * 60 * 1000;

/** Wherever a non-held status shows. */
export const WHO_GRANTS_TEXT =
  "This app can't add claims. A trusted issuer adds it with identity.addClaim; on a public network the issuers are set by governance.";

/** The "what the chain sees" sentence: Home card and guide only. */
export const PUBLIC_DATA_TEXT =
  'Role requirements and role claims are public chain data: anyone can check which identities may issue, audit or mediate. What auditors and mediators then see stays encrypted for them alone.';

/** Keys page, next to Register, when Auditor or Mediator is gated. */
export const KEY_REGISTRATION_NOTE =
  'Registering needs no role. To be named as an auditor or mediator on an asset, this identity needs the role shown below.';

export const BLOCKED_TEXT =
  "This role is not open on this network yet: a requirement is set, but no issuer is trusted for it. Only the network's governance can change that.";

export const LOOKUP_FAILED_TEXT =
  'Could not read the claims. The chain will check when you submit.';

/** Create Asset, Review step, when the requirements could not be read. */
export const REQUIREMENTS_FAILED_TEXT =
  "Could not read this network's role requirements.";

const ROLE_NAMES: Record<RoleKind, string> = {
  AssetCreator: 'Asset creator',
  Auditor: 'Auditor',
  Mediator: 'Mediator',
};

export function roleName(role: RoleKind): string {
  return ROLE_NAMES[role];
}

const ROLE_GATES: Record<RoleKind, string> = {
  AssetCreator:
    "Needed to create a confidential asset (confidentialAssets.createAsset). Checked on the identity that signs. Not checked again for minting, freezing or changing the asset's keys.",
  Auditor:
    'Needed to be named as an auditor when an asset is created or its keys are changed (createAsset, updateAssetKeys). Checked on the identity that registered the encryption key. Registering a key needs no role.',
  Mediator:
    'Needed to be named as a mediator when an asset is created or its keys are changed. Checked on the identity that registered the account. Affirming a transfer does not check it again.',
};

const MEDIATOR_FALLBACK_TEXT =
  'This network sets no separate mediator requirement, so the auditor requirement applies.';

/** What the role gates on chain; `specRole` is the entry the requirement comes from. */
export function roleGates(role: RoleKind, specRole: RoleKind = role): string {
  return specRole === role
    ? ROLE_GATES[role]
    : `${ROLE_GATES[role]} ${MEDIATOR_FALLBACK_TEXT}`;
}

function scopeLabel(scope: NonNullable<RequiredClaimView['scope']>): string {
  switch (scope.kind) {
    case 'Custom':
      return scope.text !== undefined
        ? `scope "${scope.text}"`
        : `scope ${shortenHex(scope.value)}`;
    case 'Identity':
      return `scope identity ${shortenHex(scope.value)}`;
    case 'Asset':
      return `scope asset ${scope.value}`;
  }
}

/** The claim in the chain's own variant names, so it can be matched to `identity.addClaim`. */
export function claimLabel(claim: RequiredClaimView): string {
  const scope = claim.scope ? scopeLabel(claim.scope) : undefined;
  switch (claim.type) {
    case 'CustomerDueDiligence':
      return 'CustomerDueDiligence';
    case 'Jurisdiction':
      return `Jurisdiction ${claim.jurisdiction ?? '?'}${scope ? `, ${scope}` : ''}`;
    case 'Custom':
      return `Custom claim #${claim.customTypeId ?? '?'}${scope ? `, ${scope}` : ''}`;
    default:
      return scope ? `${claim.type}, ${scope}` : claim.type;
  }
}

/** "Requires the claim {claim} from {issuer | one of these issuers}: {DIDs}.", in parts. */
export type RequirementLine =
  | {
      kind: 'gated';
      claim: string;
      /** 'issuer' or 'one of these issuers'. */
      issuerWord: string;
      issuers: string[];
      /** The whole sentence, DIDs in full. */
      text: string;
    }
  | { kind: 'blocked'; text: string };

export function requirementLine(req: RoleRequirement): RequirementLine {
  if (req.trustedIssuers.length === 0) {
    return { kind: 'blocked', text: BLOCKED_TEXT };
  }
  const claim = claimLabel(req.claim);
  const issuerWord =
    req.trustedIssuers.length === 1 ? 'issuer' : 'one of these issuers';
  return {
    kind: 'gated',
    claim,
    issuerWord,
    issuers: req.trustedIssuers,
    text: `Requires the claim ${claim} from ${issuerWord}: ${req.trustedIssuers.join(', ')}.`,
  };
}

export interface StatusBadge {
  label: string;
  color: 'green' | 'yellow' | 'red' | 'gray';
  detail?: string;
}

const date = (ms: number) => formatDateTime(ms);

/** The badge of a status; null for `notRequired` (nothing is shown). */
export function statusBadge(
  status: RoleClaimStatus,
  chainNowMs: number,
): StatusBadge | null {
  switch (status.status) {
    case 'notRequired':
      return null;
    case 'held':
      if (status.expiresAt === null) {
        return {
          label: 'Held',
          color: 'green',
          detail: `From ${shortenHex(status.issuer)}. No expiry.`,
        };
      }
      if (status.expiresAt - chainNowMs < EXPIRES_SOON_MS) {
        return {
          label: 'Expires soon',
          color: 'yellow',
          detail: `Expires ${date(status.expiresAt)}. A transaction included after that is refused.`,
        };
      }
      return {
        label: 'Held',
        color: 'green',
        detail: `From ${shortenHex(status.issuer)}. Expires ${date(status.expiresAt)}.`,
      };
    case 'expired':
      return {
        label: 'Expired',
        color: 'red',
        detail: `Expired ${date(status.expiredAt)}. An issuer must renew it.`,
      };
    case 'missing':
      return {
        label: 'Not held',
        color: 'red',
        detail: 'No claim from a trusted issuer.',
      };
    case 'blocked':
      return { label: 'Role not open', color: 'gray', detail: BLOCKED_TEXT };
  }
}

/** The badge while a lookup is not ready; null when idle. */
export function lookupBadge(
  state: 'idle' | 'loading' | 'failed',
): StatusBadge | null {
  if (state === 'loading') return { label: 'Checking…', color: 'gray' };
  if (state === 'failed') {
    return {
      label: 'Not checked',
      color: 'yellow',
      detail: LOOKUP_FAILED_TEXT,
    };
  }
  return null;
}

/** The badge of a status that is held but not "expires soon". */
export function isHeldGreen(
  status: RoleClaimStatus | undefined,
  chainNowMs: number,
): boolean {
  if (!status) return false;
  const badge = statusBadge(status, chainNowMs);
  return status.status === 'held' && badge?.color === 'green';
}

/**
 * Why a submit gated by role checks is disabled, after `lead`; undefined when it is not. Only a
 * ready lookup that refuses blocks: loading, failed and idle never do (the chain decides).
 * @param name - the name or short key of an auditor or mediator row's key
 * @param lead - e.g. "Can't create this asset yet"
 */
export function roleBlockReason(
  lookup: RoleLookup<AssetRoleClaims>,
  name: (row: AssetRoleRow) => string,
  lead: string,
): string | undefined {
  if (lookup.state !== 'ready') return undefined;
  const items = lookup.value.rows
    .filter((row) => row.did !== null && row.status && refuses(row.status))
    .map((row) => {
      const who =
        row.role === 'AssetCreator'
          ? 'your identity'
          : `${row.role === 'Auditor' ? 'auditor' : 'mediator'} ${name(row)}`;
      const label = statusBadge(row.status!, lookup.value.chainNowMs)!.label;
      return `${who}: ${label} (${roleName(row.role).toLowerCase()} role)`;
    });
  return items.length > 0 ? `${lead}: ${items.join('; ')}.` : undefined;
}

/**
 * Why "Create asset" is disabled; undefined when it is not (`roleBlockReason`).
 * @param name - the name or short key of an auditor or mediator row's key
 */
export function createAssetBlockReason(
  lookup: RoleLookup<AssetRoleClaims>,
  name: (row: AssetRoleRow) => string,
): string | undefined {
  return roleBlockReason(lookup, name, "Can't create this asset yet");
}

/** One picked key's badge in Access Control; `badge` null: show nothing for it. */
export interface PickStatus {
  encryptionKey: string;
  badge: StatusBadge | null;
}

/**
 * The picks of one role with their badges, for Access Control. Nothing when the role is not
 * gated. A key with no identity shows nothing (the "not registered" handling owns it).
 * @param keys - normalised encryption keys (`normalizeHexKey`)
 */
export function pickStatuses(
  role: 'Auditor' | 'Mediator',
  keys: readonly string[],
  lookup: RoleLookup<AssetRoleClaims>,
  roleGated: boolean,
): PickStatus[] {
  if (!roleGated) return [];
  return keys.map((encryptionKey) => {
    if (lookup.state !== 'ready') {
      return { encryptionKey, badge: lookupBadge(lookup.state) };
    }
    const row = lookup.value.rows.find(
      (r) => r.role === role && r.encryptionKey === encryptionKey,
    );
    return {
      encryptionKey,
      badge: row?.status
        ? statusBadge(row.status, lookup.value.chainNowMs)
        : null,
    };
  });
}

/** The Create Asset banner for the creator's role; null: no banner. */
export interface CreatorBanner {
  color: 'red' | 'gray' | 'yellow';
  title: string;
  /** The status detail, when there is one. */
  detail?: string;
}

/**
 * Shown on every step when AssetCreator is gated and the creator's row is not held (green).
 * Nothing while loading.
 */
export function creatorBanner(
  lookup: RoleLookup<AssetRoleClaims>,
  creatorGated: boolean,
): CreatorBanner | null {
  if (!creatorGated) return null;
  if (lookup.state === 'failed') {
    const badge = lookupBadge('failed')!;
    return { color: 'yellow', title: badge.label, detail: badge.detail };
  }
  if (lookup.state !== 'ready') return null;
  const row = lookup.value.rows.find((r) => r.role === 'AssetCreator');
  if (!row?.status) return null;
  const badge = statusBadge(row.status, lookup.value.chainNowMs);
  if (!badge || badge.color === 'green') return null;
  return { color: badge.color, title: badge.label, detail: badge.detail };
}

/** A row of `RoleClaimsTable`. */
export interface RoleTableRow {
  key: string;
  /** "You", a key's name, or a short key. */
  who: string;
  role: RoleKind;
  /** The required claim (`claimLabel`). */
  claim: string;
  /** null: `note` is shown instead. */
  badge: StatusBadge | null;
  note?: string;
}

export const KEY_NOT_REGISTERED_NOTE = 'Key not registered';

/**
 * The rows of the Review step's table: each check the chain will make, for the gated roles
 * only. The creator is "You".
 */
export function assetRoleRows(
  value: AssetRoleClaims,
  name: (row: AssetRoleRow) => string,
): RoleTableRow[] {
  return value.rows.flatMap((row, i) => {
    const requirement = value.requirements[row.role];
    if (!requirement) return [];
    const base = {
      key: `${row.role}:${row.encryptionKey ?? ''}:${i}`,
      who: row.role === 'AssetCreator' ? 'You' : name(row),
      role: row.role,
      claim: claimLabel(requirement.claim),
    };
    if (row.did === null || !row.status) {
      return [{ ...base, badge: null, note: KEY_NOT_REGISTERED_NOTE }];
    }
    return [{ ...base, badge: statusBadge(row.status, value.chainNowMs) }];
  });
}
