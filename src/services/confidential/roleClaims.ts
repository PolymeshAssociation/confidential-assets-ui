/**
 * Role claims: which identities the chain lets create assets, audit and mediate
 *
 * The confidential-assets pallet can require an identity claim per role. The requirements are
 * set by Root (`setRequiredClaim`, `removeRequiredClaim`); the claims themselves are granted by
 * `identity.addClaim`, signed by one of the role's trusted issuers. This service only reads.
 *
 * Storage read (all public chain data; a lookup tells the RPC node which identities and keys
 * this user is looking at):
 * - `confidentialAssets.requiredClaims(role)` -> `Option<{ claim, trustedIssuers }>`. No entry:
 *   the role is permissionless. An entry with no issuer: nobody can hold the role.
 * - `identity.claims({ target, claimType }, { issuer, scope })` -> `Option<IdentityClaim>`.
 * - `confidentialAssets.encryptionKeyDid(enc)`, `encryptionKeyAccount(enc)`, `accountDid(acct)`
 *   to find the identity the chain checks for a key; `timestamp.now` for expiry.
 *
 * What each role gates (the pallet's `ensure_role_claim` call sites):
 * - AssetCreator: `createAsset`, on the signer's identity. Not checked again for minting,
 *   freezing or changing the asset's keys.
 * - Auditor: being named as auditor in `createAsset` or `updateAssetKeys`, on the identity of
 *   `encryptionKeyDid(key)`; also `distributeEncryptionKey` (caller and recipients).
 * - Mediator: being named as mediator in `createAsset` or `updateAssetKeys`, on the identity
 *   of `accountDid(encryptionKeyAccount(key))`. When no Mediator entry is set, the Auditor
 *   entry applies to mediators (`required_claim_for`).
 * Registering a key or an account is never gated, and the claims are checked when the asset's
 * key list is written, never at settlement.
 *
 * The rule (`ensure_role_claim`): the role passes when it has no requirement, or when for one
 * trusted issuer the claim stored under (did, claim type) (issuer, claim scope) exists, equals
 * the required claim, and has no expiry or an expiry after the block's `timestamp.now`.
 *
 * Every read is at one block (the best head). A failed read throws: it is never reported as
 * "not held" or "not required".
 */

import type { ApiPromise } from '@polkadot/api';
import type { ApiDecoration } from '@polkadot/api/types';
import type { Option, u64 } from '@polkadot/types';
import type {
  PalletConfidentialAssetsRequiredClaim,
  PolymeshPrimitivesIdentityClaimClaim,
  PolymeshPrimitivesIdentityClaimScope,
} from '@polkadot/types/lookup';
import { isUtf8, u8aToString } from '@polkadot/util';
import { apiAtBest } from './chainBlock';
import { readAccountDid } from './chainReads';

export type RoleKind = 'AssetCreator' | 'Auditor' | 'Mediator';
export const ROLE_KINDS: readonly RoleKind[] = [
  'AssetCreator',
  'Auditor',
  'Mediator',
];

/** A required claim as plain values, for display. */
export interface RequiredClaimView {
  /** The variant: 'KnowYourCustomer', 'Custom', ... */
  type: string;
  /** For `Custom`: the custom claim type id. */
  customTypeId?: number;
  /** For `Jurisdiction`: the country code. */
  jurisdiction?: string;
  /** `text` is set for a Custom scope whose bytes are printable UTF-8. */
  scope: {
    kind: 'Identity' | 'Asset' | 'Custom';
    value: string;
    text?: string;
  } | null;
  /** SCALE hex of the whole claim: what equality is checked on. */
  encoded: string;
}

export interface RoleRequirement {
  role: RoleKind;
  /** The entry it comes from: 'Auditor' for a Mediator with no entry of its own. */
  specRole: RoleKind;
  claim: RequiredClaimView;
  /** DIDs, 0x hex. Empty: the role is blocked for everyone. */
  trustedIssuers: string[];
}

/** null = the role is permissionless on this chain. */
export type RoleRequirements = Record<RoleKind, RoleRequirement | null>;

export type RoleClaimStatus =
  | { status: 'notRequired' }
  /** The role has an entry with no trusted issuer. */
  | { status: 'blocked' }
  /** `expiresAt` in milliseconds. */
  | { status: 'held'; issuer: string; expiresAt: number | null }
  | { status: 'expired'; issuer: string; expiredAt: number }
  | { status: 'missing' };

/** One claim found under (did, claim type) (issuer, scope). */
export interface FoundClaim {
  issuer: string;
  /** Milliseconds; null for no expiry. */
  expiry: number | null;
  /** The stored claim equals the required one (same variant, value and scope). */
  equalsRequired: boolean;
}

/** The mediator fallback of the pallet's `required_claim_for`. Pure. */
export function effectiveRequirements(
  entries: Partial<
    Record<RoleKind, Omit<RoleRequirement, 'role' | 'specRole'>>
  >,
): RoleRequirements {
  const from = (role: RoleKind, specRole: RoleKind): RoleRequirement | null => {
    const entry = entries[specRole];
    return entry ? { ...entry, role, specRole } : null;
  };
  return {
    AssetCreator: from('AssetCreator', 'AssetCreator'),
    Auditor: from('Auditor', 'Auditor'),
    Mediator: entries.Mediator
      ? from('Mediator', 'Mediator')
      : from('Mediator', 'Auditor'),
  };
}

function isLive(expiry: number | null, chainNowMs: number): boolean {
  return expiry === null || expiry > chainNowMs;
}

/** The pallet's check for one role and one identity, from the claims found. Pure. */
export function decideRoleClaim(
  requirement: RoleRequirement | null,
  found: readonly FoundClaim[],
  chainNowMs: number,
): RoleClaimStatus {
  if (!requirement) return { status: 'notRequired' };
  if (requirement.trustedIssuers.length === 0) return { status: 'blocked' };
  const issuers = new Set(requirement.trustedIssuers);
  const equal = found.filter((f) => f.equalsRequired && issuers.has(f.issuer));
  const live = equal.filter((f) => isLive(f.expiry, chainNowMs));
  if (live.length > 0) {
    const best =
      live.find((f) => f.expiry === null) ??
      live.reduce((a, b) => ((b.expiry ?? 0) > (a.expiry ?? 0) ? b : a));
    return { status: 'held', issuer: best.issuer, expiresAt: best.expiry };
  }
  if (equal.length > 0) {
    const last = equal.reduce((a, b) =>
      (b.expiry ?? 0) > (a.expiry ?? 0) ? b : a,
    );
    return {
      status: 'expired',
      issuer: last.issuer,
      expiredAt: last.expiry ?? 0,
    };
  }
  return { status: 'missing' };
}

/** True when any role has a requirement. Pure. */
export function isGated(requirements: RoleRequirements): boolean {
  return ROLE_KINDS.some((role) => requirements[role] !== null);
}

/** A status the chain refuses: blocked, expired or missing. Pure. */
export function refuses(status: RoleClaimStatus): boolean {
  return (
    status.status === 'blocked' ||
    status.status === 'expired' ||
    status.status === 'missing'
  );
}

/**
 * The `identity.claims` keys a claim is stored under, as the pallet builds them: the claim
 * type (`claim_type()`) and the scope (`as_scope()`).
 */
export function claimLookupKeys(claim: PolymeshPrimitivesIdentityClaimClaim): {
  claimType: string | { Custom: number };
  scope: PolymeshPrimitivesIdentityClaimScope | null;
} {
  if (claim.isCustom) {
    const [id, scope] = claim.asCustom;
    return {
      claimType: { Custom: id.toNumber() },
      scope: scope.isSome ? scope.unwrap() : null,
    };
  }
  if (claim.isCustomerDueDiligence) {
    return { claimType: claim.type, scope: null };
  }
  if (claim.isJurisdiction) {
    return { claimType: claim.type, scope: claim.asJurisdiction[1] };
  }
  const scoped: Record<string, () => PolymeshPrimitivesIdentityClaimScope> = {
    Accredited: () => claim.asAccredited,
    Affiliate: () => claim.asAffiliate,
    BuyLockup: () => claim.asBuyLockup,
    SellLockup: () => claim.asSellLockup,
    KnowYourCustomer: () => claim.asKnowYourCustomer,
    Exempted: () => claim.asExempted,
    Blocked: () => claim.asBlocked,
  };
  const scope = scoped[claim.type];
  if (!scope) throw new Error(`Unknown claim variant ${claim.type}`);
  return { claimType: claim.type, scope: scope() };
}

/** Printable UTF-8 text of `bytes`, or undefined. */
function printableText(bytes: Uint8Array): string | undefined {
  if (bytes.length === 0 || !isUtf8(bytes)) return undefined;
  const text = u8aToString(bytes);
  // Control characters (C0, DEL, C1) make it not printable.
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001f\u007f-\u009f]/.test(text) ? undefined : text;
}

/** A claim codec as plain values. */
export function claimView(
  claim: PolymeshPrimitivesIdentityClaimClaim,
): RequiredClaimView {
  const { scope } = claimLookupKeys(claim);
  const view: RequiredClaimView = {
    type: claim.type,
    scope: null,
    encoded: claim.toHex(),
  };
  if (claim.isCustom) view.customTypeId = claim.asCustom[0].toNumber();
  if (claim.isJurisdiction) view.jurisdiction = claim.asJurisdiction[0].type;
  if (scope) {
    if (scope.isIdentity) {
      view.scope = { kind: 'Identity', value: scope.asIdentity.toHex() };
    } else if (scope.isAsset) {
      view.scope = { kind: 'Asset', value: scope.asAsset.toHex() };
    } else {
      const text = printableText(scope.asCustom.toU8a(true));
      view.scope = {
        kind: 'Custom',
        value: scope.asCustom.toHex(),
        ...(text !== undefined ? { text } : {}),
      };
    }
  }
  return view;
}

/** A u64 of milliseconds as a number; above `Number.MAX_SAFE_INTEGER`: null (no expiry). */
function msOrNull(value: u64): number | null {
  const big = value.toBigInt();
  return big > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(big);
}

export interface RoleClaimsAt {
  blockHash: string;
  /** `timestamp.now` at the block, in milliseconds. */
  chainNowMs: number;
  requirements: RoleRequirements;
}

interface Spec {
  claim: PolymeshPrimitivesIdentityClaimClaim;
  trustedIssuers: string[];
}

interface Snapshot extends RoleClaimsAt {
  at: ApiDecoration<'promise'>;
  /** The codecs behind `requirements`, after the mediator fallback. */
  specs: Record<RoleKind, Spec | null>;
}

async function readSnapshot(polkadotApi: ApiPromise): Promise<Snapshot> {
  const best = await apiAtBest(polkadotApi);
  const { at } = best;
  const [now, ...entries] = await Promise.all([
    at.query.timestamp.now(),
    ...ROLE_KINDS.map(
      (role) =>
        at.query.confidentialAssets.requiredClaims(role) as Promise<
          Option<PalletConfidentialAssetsRequiredClaim>
        >,
    ),
  ]);
  const raw: Partial<Record<RoleKind, Spec>> = {};
  ROLE_KINDS.forEach((role, i) => {
    const entry = entries[i];
    if (entry.isSome) {
      const { claim, trustedIssuers } = entry.unwrap();
      raw[role] = {
        claim,
        trustedIssuers: trustedIssuers.map((did) => did.toHex()),
      };
    }
  });
  const specs: Record<RoleKind, Spec | null> = {
    AssetCreator: raw.AssetCreator ?? null,
    Auditor: raw.Auditor ?? null,
    Mediator: raw.Mediator ?? raw.Auditor ?? null,
  };
  const requirements = effectiveRequirements(
    Object.fromEntries(
      Object.entries(raw).map(([role, spec]) => [
        role,
        { claim: claimView(spec.claim), trustedIssuers: spec.trustedIssuers },
      ]),
    ),
  );
  return {
    at,
    specs,
    blockHash: best.hash,
    chainNowMs: msOrNull(now) ?? Number.MAX_SAFE_INTEGER,
    requirements,
  };
}

/**
 * The three role requirements, at the best head.
 * @throws the chain error
 */
export async function queryRoleRequirements(
  polkadotApi: ApiPromise,
): Promise<RoleClaimsAt> {
  const { blockHash, chainNowMs, requirements } =
    await readSnapshot(polkadotApi);
  return { blockHash, chainNowMs, requirements };
}

/** The status of `role` for `did`, from the claims stored under each trusted issuer. */
async function roleStatus(
  snap: Snapshot,
  role: RoleKind,
  did: string,
): Promise<RoleClaimStatus> {
  const requirement = snap.requirements[role];
  const spec = snap.specs[role];
  if (!requirement || !spec || spec.trustedIssuers.length === 0) {
    return decideRoleClaim(requirement, [], snap.chainNowMs);
  }
  const { claimType, scope } = claimLookupKeys(spec.claim);
  const found = await Promise.all(
    spec.trustedIssuers.map(async (issuer): Promise<FoundClaim | null> => {
      const stored = await snap.at.query.identity.claims(
        { target: did, claimType },
        { issuer, scope },
      );
      if (stored.isNone) return null;
      const c = stored.unwrap();
      return {
        issuer,
        expiry: c.expiry.isSome ? msOrNull(c.expiry.unwrap()) : null,
        equalsRequired: c.claim.eq(spec.claim),
      };
    }),
  );
  return decideRoleClaim(
    requirement,
    found.filter((f): f is FoundClaim => f !== null),
    snap.chainNowMs,
  );
}

/** All three roles for one identity. */
export interface IdentityRoleClaims extends RoleClaimsAt {
  did: string;
  roles: Record<RoleKind, RoleClaimStatus>;
}

/**
 * The status of each role for `did`, at the best head.
 * @throws the chain error
 */
export async function queryIdentityRoleClaims(
  polkadotApi: ApiPromise,
  did: string,
): Promise<IdentityRoleClaims> {
  const snap = await readSnapshot(polkadotApi);
  const statuses = await Promise.all(
    ROLE_KINDS.map((role) => roleStatus(snap, role, did)),
  );
  const roles = Object.fromEntries(
    ROLE_KINDS.map((role, i) => [role, statuses[i]]),
  ) as Record<RoleKind, RoleClaimStatus>;
  return {
    blockHash: snap.blockHash,
    chainNowMs: snap.chainNowMs,
    requirements: snap.requirements,
    did,
    roles,
  };
}

/** What `createAsset` / `updateAssetKeys` would check. */
export interface AssetRoleSubjects {
  /** The signer's identity; omit for `updateAssetKeys` (the owner's claim is not checked there). */
  creatorDid?: string;
  /** Encryption keys, 0x hex. */
  auditors: readonly string[];
  /** Encryption keys, 0x hex. */
  mediators: readonly string[];
}

export interface AssetRoleRow {
  role: RoleKind;
  /** The encryption key, for an auditor or mediator row. */
  encryptionKey?: string;
  /** null: the key is not registered (the chain refuses with another error first). */
  did: string | null;
  /** undefined when `did` is null. */
  status?: RoleClaimStatus;
}

export interface AssetRoleClaims extends RoleClaimsAt {
  rows: AssetRoleRow[];
  /** No row refuses. Rows with a null DID don't count: other validation owns them. */
  ok: boolean;
}

/**
 * The role checks `createAsset` (or, without `creatorDid`, `updateAssetKeys`) would make, at the
 * best head: the creator's AssetCreator role, each auditor key's identity
 * (`encryptionKeyDid`) for Auditor, and each mediator key's identity (`accountDid` of
 * `encryptionKeyAccount`) for Mediator. One lookup per (role, identity).
 * @throws the chain error
 */
export async function queryAssetRoleClaims(
  polkadotApi: ApiPromise,
  subjects: AssetRoleSubjects,
): Promise<AssetRoleClaims> {
  const snap = await readSnapshot(polkadotApi);
  const { at } = snap;
  const lookups = new Map<string, Promise<RoleClaimStatus>>();
  const statusOf = (role: RoleKind, did: string) => {
    const key = `${role}:${did}`;
    let pending = lookups.get(key);
    if (!pending) {
      pending = roleStatus(snap, role, did);
      lookups.set(key, pending);
    }
    return pending;
  };

  const auditorDid = async (enc: string): Promise<string | null> => {
    const did = await at.query.confidentialAssets.encryptionKeyDid(enc);
    return did.isSome ? did.unwrap().toHex() : null;
  };
  const mediatorDid = async (enc: string): Promise<string | null> => {
    const account = await at.query.confidentialAssets.encryptionKeyAccount(enc);
    if (account.isNone) return null;
    return readAccountDid(at, account.unwrap().toHex());
  };

  const [auditorDids, mediatorDids] = await Promise.all([
    Promise.all(subjects.auditors.map(auditorDid)),
    Promise.all(subjects.mediators.map(mediatorDid)),
  ]);

  const pending: Promise<AssetRoleRow>[] = [];
  const row = async (
    role: RoleKind,
    did: string | null,
    encryptionKey?: string,
  ): Promise<AssetRoleRow> => ({
    role,
    ...(encryptionKey !== undefined ? { encryptionKey } : {}),
    did,
    ...(did !== null ? { status: await statusOf(role, did) } : {}),
  });
  if (subjects.creatorDid !== undefined) {
    pending.push(row('AssetCreator', subjects.creatorDid));
  }
  subjects.auditors.forEach((enc, i) =>
    pending.push(row('Auditor', auditorDids[i], enc)),
  );
  subjects.mediators.forEach((enc, i) =>
    pending.push(row('Mediator', mediatorDids[i], enc)),
  );
  const rows = await Promise.all(pending);
  return {
    blockHash: snap.blockHash,
    chainNowMs: snap.chainNowMs,
    requirements: snap.requirements,
    rows,
    ok: rows.every((r) => !r.status || !refuses(r.status)),
  };
}
