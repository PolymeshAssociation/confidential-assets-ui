/**
 * Settlement role helpers (pure)
 *
 * After decryption a leg's roles come from the leg itself (`SettlementLegDetails.roles`). The
 * one place roles are computed here is at creation, before anything is decrypted: from the
 * leg's keys and the asset's current mediators and auditors. Decryption refines them later.
 */

import type { SettlementRole } from '@/types/settlement';
import { normalizeHexKey } from '@/utils/hex';

export interface CreatorRolesParams {
  senderEncryptionKey: string;
  receiverEncryptionKey: string;
  /** The asset's current mediator account public keys. */
  assetMediators: string[];
  /** The asset's current auditor encryption public keys (mediators' own keys excluded). */
  assetAuditors: string[];
  userPublicKey: string;
  userEncryptionPublicKey: string;
}

/**
 * The creator's roles in a new leg. A party who also mediates the leg gets both roles. An
 * auditor role is added only when the account doesn't mediate the leg: the chain stores a
 * mediator's encryption key among the asset's encryption keys too.
 */
export function creatorRolesForLeg(p: CreatorRolesParams): SettlementRole[] {
  const me = normalizeHexKey(p.userPublicKey);
  const myEnc = normalizeHexKey(p.userEncryptionPublicKey);
  const roles: SettlementRole[] = [];
  if (normalizeHexKey(p.senderEncryptionKey) === myEnc) roles.push('sender');
  if (normalizeHexKey(p.receiverEncryptionKey) === myEnc)
    roles.push('receiver');
  const isMediator = p.assetMediators.some((k) => normalizeHexKey(k) === me);
  if (isMediator) roles.push('mediator');
  if (
    !isMediator &&
    p.assetAuditors.some((k) => normalizeHexKey(k) === myEnc)
  ) {
    roles.push('auditor');
  }
  return roles;
}

/**
 * `existing` plus the roles of `found` it lacks, or `null` when `found` adds nothing (so the
 * caller can skip a save).
 */
export function mergeRoles(
  existing: readonly SettlementRole[],
  found: Iterable<SettlementRole>,
): SettlementRole[] | null {
  const merged = [...existing];
  for (const role of found) {
    if (!merged.includes(role)) merged.push(role);
  }
  return merged.length === existing.length ? null : merged;
}
