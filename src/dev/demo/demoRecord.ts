/**
 * The guided demo's record of what it made on this chain: public values only (addresses,
 * identities, account public keys, IDs, block numbers and hashes). Saved in `localStorage`
 * under the chain's genesis hash, parsed strictly: a malformed value is dropped with a warning.
 * No field can hold a secret: there is none to put in it.
 */

import { isHex32Lower } from '@/utils/hex';
import type { DemoRole } from '../devSigner';
import { DEMO_ROLES } from '../devSigner';

export interface DemoActorRecord {
  /** SS58 signing account. */
  address: string;
  /** The actor's identity (0x hex). */
  did: string;
  /** The confidential account (0x hex). */
  accountPublicKey: string;
}

export interface DemoRecord {
  version: 1;
  /** The block of the asset's creation: if the chain no longer has it, the chain was reset. */
  anchor: { block: number; hash: string } | null;
  actors: Partial<Record<DemoRole, DemoActorRecord>>;
  assetId: number | null;
  /** The instant settlement that issued to Investor A. */
  issuanceId: string | null;
  /** The walked transfer. */
  settlementId: string | null;
  /** Steps done for the current asset (`mint:<id>`, `issue:<id>`, `walk:<id>:<step>`). */
  done: string[];
}

export function emptyRecord(): DemoRecord {
  return {
    version: 1,
    anchor: null,
    actors: {},
    assetId: null,
    issuanceId: null,
    settlementId: null,
    done: [],
  };
}

export function demoRecordKey(genesisHash: string): string {
  return `polymesh_demo_${genesisHash.toLowerCase()}`;
}

const isHex32 = (v: unknown): v is string =>
  typeof v === 'string' && isHex32Lower(v);
const isNat = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** A record from its JSON, or `null` (with a warning) when anything in it is off. */
export function parseDemoRecord(json: string | null): DemoRecord | null {
  if (json === null) return null;
  const drop = (why: string) => {
    console.warn(`[Demo] dropping a malformed demo record: ${why}.`);
    return null;
  };
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return drop('not JSON');
  }
  if (!raw || typeof raw !== 'object') return drop('not an object');
  const r = raw as Record<string, unknown>;
  if (r.version !== 1) return drop('unknown version');
  const allowed = new Set([
    'version',
    'anchor',
    'actors',
    'assetId',
    'issuanceId',
    'settlementId',
    'done',
  ]);
  for (const k of Object.keys(r)) {
    if (!allowed.has(k)) return drop(`unknown field ${k}`);
  }
  let anchor: DemoRecord['anchor'] = null;
  if (r.anchor !== null) {
    const a = r.anchor as Record<string, unknown> | undefined;
    if (
      !a ||
      !isNat(a.block) ||
      !isHex32(a.hash) ||
      Object.keys(a).length !== 2
    )
      return drop('anchor');
    anchor = { block: a.block, hash: a.hash };
  }
  if (!r.actors || typeof r.actors !== 'object') return drop('actors');
  const actors: DemoRecord['actors'] = {};
  for (const [role, v] of Object.entries(r.actors as Record<string, unknown>)) {
    if (!DEMO_ROLES.includes(role as DemoRole)) return drop(`actor ${role}`);
    const a = v as Record<string, unknown>;
    if (
      !a ||
      typeof a.address !== 'string' ||
      !/^[1-9A-HJ-NP-Za-km-z]{46,48}$/.test(a.address) ||
      !isHex32(a.did) ||
      !isHex32(a.accountPublicKey) ||
      Object.keys(a).length !== 3
    )
      return drop(`actor ${role}`);
    actors[role as DemoRole] = {
      address: a.address,
      did: a.did,
      accountPublicKey: a.accountPublicKey,
    };
  }
  if (r.assetId !== null && !isNat(r.assetId)) return drop('assetId');
  if (r.issuanceId !== null && !isHex32(r.issuanceId))
    return drop('issuanceId');
  if (r.settlementId !== null && !isHex32(r.settlementId))
    return drop('settlementId');
  if (
    !Array.isArray(r.done) ||
    !r.done.every((d) => typeof d === 'string' && /^[a-z0-9:]{1,64}$/i.test(d))
  )
    return drop('done');
  return {
    version: 1,
    anchor,
    actors,
    assetId: r.assetId as number | null,
    issuanceId: r.issuanceId as string | null,
    settlementId: r.settlementId as string | null,
    done: [...(r.done as string[])],
  };
}

export function serializeDemoRecord(record: DemoRecord): string {
  return JSON.stringify(record);
}
