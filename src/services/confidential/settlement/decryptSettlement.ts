/**
 * Decrypt Settlement Instruction Service
 *
 * Decrypts settlement legs to show their details and the account's roles in them. The
 * decryption runs in the worker (`dartHandler.ts`), which holds the keys:
 * - as the sender or receiver with `tryDecrypt(keys)`; a leg can hide the counterparty, whose
 *   key is then `null`. A party that also mediates the leg is found with `mediatorIndex`;
 * - otherwise as a mediator or auditor with `tryDecryptAsMediatorOrAuditor`, passing the
 *   account public key as `affirmationKey` so that a mediator is reported as one, with its
 *   index (`roleIndex`).
 *
 * The user's mediator index comes from the leg itself, so it stays right after the asset's
 * mediators change.
 */

import type {
  DecryptedLegResult,
  SettlementLegDetails,
  SettlementRole,
} from '@/types/settlement';
import { getErrorMessage } from '@/utils/error';
import type { ApiPromise } from '@polkadot/api';
import type { BalanceLike, LegRole } from '@polymesh/dart-wasm';
import type { DartApi, DecryptedLegValues } from '../dartApi';
import { DartWorkerError } from '../dartApi';
import {
  NotInvolvedInLegError,
  queryEncryptedLegBytes,
  querySettlementLegIds,
} from './settlementHelpers';

export type { DecryptedLegValues } from '../dartApi';

// ============================================================================
// Types
// ============================================================================

/** Bounds for the mediator/auditor decryption (`DecryptOptions`). */
export interface LegDecryptBounds {
  /**
   * The largest amount to accept, e.g. the asset's total supply. It bounds the amount search
   * of a mediator or auditor decryption, whose time grows with it. A leg over it fails
   * (`AmountMismatch`). Required, so that every caller decides: `null` means unbounded (the
   * search then covers the library's whole amount range).
   */
  maxAmount: BalanceLike | null;
  /** The largest asset ID to accept (e.g. `nextAssetId - 1`). */
  maxAssetId?: number | null;
}

/**
 * Bounds read only when they are needed: a leg the account decrypts as a sender or receiver
 * never calls `resolve`. `resolve` should be cheap to call repeatedly (cache it).
 */
export interface LazyLegDecryptBounds {
  resolveBounds: () => Promise<LegDecryptBounds>;
}

export interface DecryptSettlementParams extends LegDecryptBounds {
  /** Settlement reference (32 bytes as hex). */
  settlementId: string;
  /** Leg index to decrypt. */
  legId: number;
  polkadotApi: ApiPromise;
  /** The holder of the account's keys (the DART worker in the browser). */
  dart: DartApi;
}

export interface DecryptSettlementResult {
  leg: SettlementLegDetails;
  /**
   * How the leg was decrypted: `participant` with the account keys (sender or receiver),
   * otherwise the role DART reported for the encryption key (`mediator` or `auditor`).
   */
  decryptedAs: 'participant' | 'mediator' | 'auditor';
}

// ============================================================================
// Pure mapping
// ============================================================================

/**
 * Maps a decrypted leg to `SettlementLegDetails`.
 *
 * @param extra.mediatorIndex - The account's mediator index found with `mediatorIndex` (a
 *   sender or receiver that also mediates the leg)
 * @param extra.ownEncryptionKey - The account's encryption key (hex), to spot a self-transfer
 *   (DART reports `Sender` for it)
 */
export function legDetailsFromDecrypted(
  legId: number,
  leg: DecryptedLegValues,
  extra: { mediatorIndex?: number; ownEncryptionKey?: string } = {},
): SettlementLegDetails {
  const roles: SettlementRole[] = [];
  let mediatorIndex: number | undefined;

  switch (leg.role) {
    case 'Sender':
      roles.push('sender');
      if (
        extra.ownEncryptionKey !== undefined &&
        leg.receiver === extra.ownEncryptionKey
      ) {
        roles.push('receiver');
      }
      break;
    case 'Receiver':
      roles.push('receiver');
      break;
    case 'Mediator':
      roles.push('mediator');
      mediatorIndex = leg.roleIndex;
      break;
    case 'Auditor':
      roles.push('auditor');
      break;
  }
  if (mediatorIndex === undefined && extra.mediatorIndex !== undefined) {
    mediatorIndex = extra.mediatorIndex;
    roles.push('mediator');
  }

  return {
    legId,
    assetId: leg.assetId.toString(),
    amount: leg.amount.toString(),
    senderEncryptionKey: leg.sender ?? null,
    receiverEncryptionKey: leg.receiver ?? null,
    roles,
    ...(mediatorIndex !== undefined ? { mediatorIndex } : {}),
  };
}

/** `decryptedAs` for a leg's details. */
function decryptedAsOf(role: LegRole): DecryptSettlementResult['decryptedAs'] {
  if (role === 'Mediator') return 'mediator';
  if (role === 'Auditor') return 'auditor';
  return 'participant';
}

// ============================================================================
// Decryption
// ============================================================================

/**
 * Decrypts a leg as its sender or receiver (`tryDecrypt`), or returns `undefined` if the
 * account is neither. Needs no bound.
 *
 * @param legBytes - The encrypted leg (`queryEncryptedLegBytes`)
 */
export async function decryptLegAsParty(
  legId: number,
  legBytes: Uint8Array,
  dart: Pick<DartApi, 'decryptLegAsParty'>,
): Promise<DecryptSettlementResult | undefined> {
  const asParty = await dart.decryptLegAsParty({ legBytes });
  if (!asParty) return undefined;
  return {
    leg: legDetailsFromDecrypted(legId, asParty.leg, {
      mediatorIndex: asParty.mediatorIndex,
      ownEncryptionKey: asParty.ownEncryptionKey,
    }),
    decryptedAs: 'participant',
  };
}

/**
 * Decrypts a leg as a mediator or auditor (`tryDecryptAsMediatorOrAuditor`, with the account
 * public key as `affirmationKey`).
 *
 * @throws NotInvolvedInLegError if the account's encryption key can't decrypt it
 */
export async function decryptLegAsKeyHolder(
  legId: number,
  legBytes: Uint8Array,
  dart: Pick<DartApi, 'decryptLegAsKeyHolder'>,
  bounds: LegDecryptBounds,
): Promise<DecryptSettlementResult> {
  const values = await dart.decryptLegAsKeyHolder({
    legBytes,
    maxAmount: bounds.maxAmount,
    maxAssetId: bounds.maxAssetId ?? null,
  });
  if (!values) throw new NotInvolvedInLegError();
  return {
    leg: legDetailsFromDecrypted(legId, values),
    decryptedAs: decryptedAsOf(values.role),
  };
}

/**
 * Decrypts one encrypted leg with the account's keys: as a party first, then as a mediator or
 * auditor.
 *
 * @throws NotInvolvedInLegError if the account is neither party, mediator nor auditor
 * @throws DartWasmError `DecodeFailed` (malformed leg), `DecryptFailed` (a party's leg that
 *   doesn't decrypt), `AmountMismatch` / `AssetMismatch` (over the bounds)
 */
export async function decryptEncryptedLeg(
  legId: number,
  legBytes: Uint8Array,
  dart: Pick<DartApi, 'decryptLegAsParty' | 'decryptLegAsKeyHolder'>,
  bounds: LegDecryptBounds,
): Promise<DecryptSettlementResult> {
  return (
    (await decryptLegAsParty(legId, legBytes, dart)) ??
    (await decryptLegAsKeyHolder(legId, legBytes, dart, bounds))
  );
}

/** `decryptEncryptedLeg` that reads the bounds only if the account is not a party. */
export async function decryptEncryptedLegLazily(
  legId: number,
  legBytes: Uint8Array,
  dart: Pick<DartApi, 'decryptLegAsParty' | 'decryptLegAsKeyHolder'>,
  bounds: LegDecryptBounds | LazyLegDecryptBounds,
): Promise<DecryptSettlementResult> {
  const asParty = await decryptLegAsParty(legId, legBytes, dart);
  if (asParty) return asParty;
  const resolved =
    'resolveBounds' in bounds ? await bounds.resolveBounds() : bounds;
  return decryptLegAsKeyHolder(legId, legBytes, dart, resolved);
}

export type DecryptSettlementParamsAny = Omit<
  DecryptSettlementParams,
  keyof LegDecryptBounds
> &
  (LegDecryptBounds | LazyLegDecryptBounds);

/**
 * Decrypt a settlement leg to view its details. With `resolveBounds`, the bounds are read only
 * when the account is not the leg's sender or receiver.
 *
 * @throws Error if the leg is not on chain, NotInvolvedInLegError, or a DartWasmError (see
 *   `decryptEncryptedLeg`)
 */
export async function decryptSettlement(
  params: DecryptSettlementParamsAny,
): Promise<DecryptSettlementResult> {
  const { settlementId, legId, polkadotApi, dart, ...bounds } = params;
  const legBytes = await queryEncryptedLegBytes(
    polkadotApi,
    settlementId,
    legId,
  );
  return decryptEncryptedLegLazily(legId, legBytes, dart, bounds);
}

/** The `DecryptedLegResult` of a leg whose decryption threw. */
export function decryptedLegResultFromError(
  legId: number,
  err: unknown,
): DecryptedLegResult {
  if (err instanceof NotInvolvedInLegError) {
    return { status: 'not-involved', legId };
  }
  return { status: 'failed', legId, error: getErrorMessage(err) };
}

/** Maps one leg's decryption to a `DecryptedLegResult`; never rejects. */
export async function toDecryptedLegResult(
  legId: number,
  decrypt: () => Promise<DecryptSettlementResult>,
): Promise<DecryptedLegResult> {
  try {
    const { leg } = await decrypt();
    return { status: 'success', legId, leg, roles: leg.roles };
  } catch (err) {
    return decryptedLegResultFromError(legId, err);
  }
}

export type DecryptSettlementLegsParams = {
  settlementId: string;
  /** The legs to decrypt. Defaults to every leg still on chain. */
  legIds?: number[];
  polkadotApi: ApiPromise;
  /** The holder of the account's keys (the DART worker in the browser). */
  dart: DartApi;
  /** Called with each leg's result as it is known. */
  onLegDecrypted?: (result: DecryptedLegResult) => void;
} & (LegDecryptBounds | LazyLegDecryptBounds);

/**
 * Decrypts a settlement's legs one by one, so that a malformed or undecryptable leg doesn't
 * hide the others: each leg gives `success`, `not-involved` or `failed`. With `resolveBounds`,
 * the bounds are read only for a leg the account is not a party of.
 *
 * If the keys are locked during the batch (the keep-unlocked window ran out), the leg that met
 * the lock gives `failed` with the `Locked` message and the loop stops there: the remaining
 * legs are not read, and have no result. Compare the result's length with the legs asked for.
 */
export async function decryptSettlementLegs(
  params: DecryptSettlementLegsParams,
): Promise<DecryptedLegResult[]> {
  const {
    settlementId,
    polkadotApi,
    dart,
    onLegDecrypted,
    legIds: requested,
    ...bounds
  } = params;
  const legIds =
    requested ?? (await querySettlementLegIds(polkadotApi, settlementId));

  const results: DecryptedLegResult[] = [];
  for (const legId of legIds) {
    let locked = false;
    const result = await toDecryptedLegResult(legId, async () => {
      const legBytes = await queryEncryptedLegBytes(
        polkadotApi,
        settlementId,
        legId,
      );
      try {
        return await decryptEncryptedLegLazily(legId, legBytes, dart, bounds);
      } catch (err) {
        locked = err instanceof DartWorkerError && err.code === 'Locked';
        throw err;
      }
    });
    results.push(result);
    onLegDecrypted?.(result);
    // Every later leg would fail the same way: stop before reading them.
    if (locked) break;
  }
  return results;
}
