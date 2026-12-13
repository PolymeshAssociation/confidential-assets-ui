/**
 * The three files of an instant settlement built across browsers: a draft, a party's proofs,
 * and a bundle. Pure: no chain, no WASM, no storage.
 *
 * - **Draft** (coordinator → parties): the settlement proof built for one submitter
 *   (`SettlementBuilder.build(submitter)`). It holds the encrypted legs and the memo, which is
 *   what `executeInstantSettlement` will publish, and nothing more.
 * - **Proofs** (a party → the coordinator): that party's instant sender, receiver and mediator
 *   proofs, each built for the draft's submitter.
 * - **Bundle** (coordinator → submitter): `InstantSettlementProof.toHex()`, ready to sign.
 *
 * Every file is public data: proofs, references, a chain hash and an address. None holds a
 * mnemonic, key, password, state bytes, balance, amount, asset ID or party key. The serialiser
 * builds its output from the typed fields only, key by key, and the parser rebuilds every object
 * from the known fields only: anything else in a file is dropped, never stored or shown.
 */

import type { AffirmRole } from '@/types/roles';
import { decodeAddress } from '@polkadot/util-crypto';

export const DRAFT_TYPE = 'polymesh-confidential-settlement-draft';
export const PROOFS_TYPE = 'polymesh-confidential-settlement-proofs';
export const BUNDLE_TYPE = 'polymesh-confidential-settlement-bundle';

/** Text over this size is refused before it is parsed. */
export const MAX_SETTLEMENT_FILE_BYTES = 2 * 1024 * 1024;
/** Most proofs one proofs file may hold. */
export const MAX_FILE_PROOFS = 40;

export interface SettlementDraftV1 {
  type: typeof DRAFT_TYPE;
  version: 1;
  /** The chain the proof was built on (0x hex). */
  genesisHash: string;
  /** SS58 address of the account that will sign. Every proof is built for it. */
  submitter: string;
  /** `SettlementProof.settlementRef()`; checked against the proof on open. */
  settlementRef: string;
  /** `SettlementProof.toHex()`, built with `submitter`. Holds the encrypted legs and the memo. */
  settlementProof: string;
  legCount: number;
  /** `SettlementProof.rootBlock()`: the asset tree root the proof names. */
  rootBlock: number;
  createdAt: number;
}

export interface DraftProofEntry {
  role: AffirmRole;
  legId: number;
  /** Mediators only: the mediator's index in the leg, as its decryption gave it. A label, not checked. */
  mediatorIndex?: number;
  /** The proof's `toHex()`. */
  proof: string;
}

export interface SettlementProofsV1 {
  type: typeof PROOFS_TYPE;
  version: 1;
  genesisHash: string;
  settlementRef: string;
  submitter: string;
  proofs: DraftProofEntry[];
}

export interface SettlementBundleV1 {
  type: typeof BUNDLE_TYPE;
  version: 1;
  genesisHash: string;
  submitter: string;
  settlementRef: string;
  legCount: number;
  /** `InstantSettlementProof.toHex()`. */
  proof: string;
}

export type SettlementFile =
  | SettlementDraftV1
  | SettlementProofsV1
  | SettlementBundleV1;

export type SettlementFileErrorReason =
  | 'tooLarge'
  | 'notJson'
  | 'unknownType'
  | 'unsupportedVersion'
  | 'malformed';

const FILE_ERROR_MESSAGES: Record<SettlementFileErrorReason, string> = {
  tooLarge:
    'This file is too large to be a settlement draft, proofs or bundle.',
  notJson: 'This is not a settlement draft, proofs or bundle file.',
  unknownType: 'This is not a settlement draft, proofs or bundle file.',
  unsupportedVersion:
    'This file was made by a newer version of the app. Update the app to open it.',
  malformed: 'This file is damaged or incomplete.',
};

/** A file that can't be read as one of the three kinds. */
export class SettlementFileError extends Error {
  readonly reason: SettlementFileErrorReason;
  /** Which field was wrong, for `malformed` (a field name, never its value). */
  readonly field?: string;

  constructor(reason: SettlementFileErrorReason, field?: string) {
    super(FILE_ERROR_MESSAGES[reason]);
    this.name = 'SettlementFileError';
    this.reason = reason;
    if (field !== undefined) this.field = field;
  }
}

// ============================================================================
// Serialise
// ============================================================================

function entryOut(entry: DraftProofEntry): DraftProofEntry {
  return {
    role: entry.role,
    legId: entry.legId,
    ...(entry.mediatorIndex !== undefined
      ? { mediatorIndex: entry.mediatorIndex }
      : {}),
    proof: entry.proof,
  };
}

/** The file's own fields, in a fixed order: never a spread of the input. */
function fileOut(file: SettlementFile): SettlementFile {
  switch (file.type) {
    case DRAFT_TYPE:
      return {
        type: DRAFT_TYPE,
        version: 1,
        genesisHash: file.genesisHash,
        submitter: file.submitter,
        settlementRef: file.settlementRef,
        settlementProof: file.settlementProof,
        legCount: file.legCount,
        rootBlock: file.rootBlock,
        createdAt: file.createdAt,
      };
    case PROOFS_TYPE:
      return {
        type: PROOFS_TYPE,
        version: 1,
        genesisHash: file.genesisHash,
        settlementRef: file.settlementRef,
        submitter: file.submitter,
        proofs: file.proofs.map(entryOut),
      };
    case BUNDLE_TYPE:
      return {
        type: BUNDLE_TYPE,
        version: 1,
        genesisHash: file.genesisHash,
        submitter: file.submitter,
        settlementRef: file.settlementRef,
        legCount: file.legCount,
        proof: file.proof,
      };
  }
}

/** The file as JSON text (two-space indent). */
export function serializeSettlementFile(file: SettlementFile): string {
  return JSON.stringify(fileOut(file), null, 2);
}

/** `settlement-draft-<ref8>.json`, `settlement-proofs-<ref8>.json`, `settlement-bundle-<ref8>.json`. */
export function settlementFileName(file: SettlementFile): string {
  const ref8 = file.settlementRef.replace(/^0x/, '').slice(0, 8);
  const kind =
    file.type === DRAFT_TYPE
      ? 'draft'
      : file.type === PROOFS_TYPE
        ? 'proofs'
        : 'bundle';
  return `settlement-${kind}-${ref8}.json`;
}

// ============================================================================
// Parse
// ============================================================================

const HEX = /^0x[0-9a-f]*$/;

type Obj = Record<string, unknown>;

function isObject(value: unknown): value is Obj {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hexField(o: Obj, field: string, minBytes = 1): string {
  const v = o[field];
  if (
    typeof v !== 'string' ||
    !HEX.test(v) ||
    v.length % 2 !== 0 ||
    (v.length - 2) / 2 < minBytes
  ) {
    throw new SettlementFileError('malformed', field);
  }
  return v;
}

function intField(o: Obj, field: string, min: number, max: number): number {
  const v = o[field];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw new SettlementFileError('malformed', field);
  }
  return v;
}

function addressField(o: Obj, field: string): string {
  const v = o[field];
  if (typeof v !== 'string' || v.length === 0 || v.length > 128) {
    throw new SettlementFileError('malformed', field);
  }
  try {
    decodeAddress(v);
  } catch {
    throw new SettlementFileError('malformed', field);
  }
  return v;
}

const ROLES: ReadonlySet<string> = new Set(['sender', 'receiver', 'mediator']);

/**
 * One proof entry, rebuilt from its known fields only.
 * @throws SettlementFileError `malformed`
 */
export function parseDraftProofEntry(value: unknown): DraftProofEntry {
  if (!isObject(value)) throw new SettlementFileError('malformed', 'proofs');
  const role = value.role;
  if (typeof role !== 'string' || !ROLES.has(role)) {
    throw new SettlementFileError('malformed', 'role');
  }
  const entry: DraftProofEntry = {
    role: role as AffirmRole,
    legId: intField(value, 'legId', 0, 255),
    proof: hexField(value, 'proof'),
  };
  if (value.mediatorIndex !== undefined) {
    entry.mediatorIndex = intField(value, 'mediatorIndex', 0, 255);
  }
  return entry;
}

/**
 * Reads a draft, proofs or bundle file from untrusted text. Text over 2 MiB is refused before
 * `JSON.parse`. Each object is rebuilt from its known fields only.
 * @throws SettlementFileError with a `reason`
 */
export function parseSettlementFile(text: string): SettlementFile {
  // A UTF-16 length over the limit is over it in bytes too; check bytes only when close.
  if (
    text.length > MAX_SETTLEMENT_FILE_BYTES ||
    (text.length > MAX_SETTLEMENT_FILE_BYTES / 4 &&
      new TextEncoder().encode(text).length > MAX_SETTLEMENT_FILE_BYTES)
  ) {
    throw new SettlementFileError('tooLarge');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SettlementFileError('notJson');
  }
  if (!isObject(raw)) throw new SettlementFileError('notJson');
  const type = raw.type;
  if (type !== DRAFT_TYPE && type !== PROOFS_TYPE && type !== BUNDLE_TYPE) {
    throw new SettlementFileError('unknownType');
  }
  if (raw.version !== 1) throw new SettlementFileError('unsupportedVersion');

  const genesisHash = hexField(raw, 'genesisHash', 32);
  const submitter = addressField(raw, 'submitter');
  const settlementRef = hexField(raw, 'settlementRef', 32);
  switch (type) {
    case DRAFT_TYPE:
      return {
        type,
        version: 1,
        genesisHash,
        submitter,
        settlementRef,
        settlementProof: hexField(raw, 'settlementProof'),
        legCount: intField(raw, 'legCount', 1, 255),
        rootBlock: intField(raw, 'rootBlock', 0, 0xffff_ffff),
        createdAt: intField(raw, 'createdAt', 0, Number.MAX_SAFE_INTEGER),
      };
    case PROOFS_TYPE: {
      const proofs = raw.proofs;
      if (
        !Array.isArray(proofs) ||
        proofs.length < 1 ||
        proofs.length > MAX_FILE_PROOFS
      ) {
        throw new SettlementFileError('malformed', 'proofs');
      }
      return {
        type,
        version: 1,
        genesisHash,
        settlementRef,
        submitter,
        proofs: proofs.map(parseDraftProofEntry),
      };
    }
    case BUNDLE_TYPE:
      return {
        type,
        version: 1,
        genesisHash,
        submitter,
        settlementRef,
        legCount: intField(raw, 'legCount', 1, 255),
        proof: hexField(raw, 'proof'),
      };
  }
}
