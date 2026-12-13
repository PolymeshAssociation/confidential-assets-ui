/**
 * Which legs can this key read as an auditor or mediator?
 *
 * Every leg of a source (`legSource.ts`: the indexer's legs of some statuses, or chain storage)
 * goes to the worker in chunks of `KEY_HOLDER_CHUNK`, which tries
 * `SettlementLegEncrypted.tryDecryptAsMediatorOrAuditor` with the account's encryption key pair
 * and its account public key as `affirmationKey` (worker op `readLegsAsKeyHolder`). The source
 * is asked for every leg, never for this key's: what matches is decided in the worker. The
 * decrypted values come back to the page and are kept in memory only (`oversightMemory.ts`).
 *
 * Bounds (`DecryptOptions`): `maxAssetId` is read once at the finalized block, so that every leg
 * at or below that block has an asset ID within it. A mediator's leg of a newer asset fails with
 * `AssetMismatch`: the scan then re-reads `maxAssetId` once and retries those legs once. An
 * auditor's leg over `maxAssetId` reads as "not the key's" (the library can't tell them apart);
 * only legs above the finalized block can be of such an asset, and they do not move the cursor.
 * A leg over `maxAmount` is a match without values (`over-limit`).
 *
 * Why a cursor is safe: a leg's bytes never change, so "not this key's" is permanent for a key
 * (with the same bounds). Legs above the finalized block are tested and returned (`final:
 * false`) but do not move the cursor.
 */

import type { KeyHolderRole, LegParty } from '@/types/roles';
import type { BalanceLike } from '@polymesh/dart-wasm';
import type {
  DartApi,
  DecryptedLegValues,
  KeyHolderLegResult,
} from './dartApi';
import type { ScanProgress } from './legChunks';
import { assertSameLength, forEachLegChunk } from './legChunks';
import type { LegPages, SourceLeg } from './legSource';

/** Legs per `readLegsAsKeyHolder` call: progress moves, and a cancel takes effect, between. */
export const KEY_HOLDER_CHUNK = 25;

export interface KeyHolderScanBounds {
  maxAmount: BalanceLike | null;
  maxAssetId: number | null;
}

export interface KeyHolderMatch {
  leg: SourceLeg;
  role: KeyHolderRole;
  /** A mediator's index in the leg's mediator list; an auditor's key entry index. */
  roleIndex?: number;
  /** `yes`: `values` hold the decrypted leg. `over-limit`: readable, amount over `maxAmount`. */
  read: 'yes' | 'over-limit';
  values?: DecryptedLegValues;
  /** The key is also the leg's sender or receiver. */
  partyRole?: LegParty;
}

export interface KeyHolderScanResult {
  matched: KeyHolderMatch[];
  scanned: number;
  /** Legs that could not be read (bad bytes, a library error): skipped. */
  unreadable: number;
  /** The last indexer cursor at or below the finalized block, if the source gives one. */
  cursor: string | undefined;
  /** False when the source stopped at its bound before reading every leg. */
  complete: boolean;
  /** The source's last leg event (indexer), to continue a bounded scan after. */
  lastEventId?: string;
  /** The bounds the scan ended with (`maxAssetId` may have been re-read). */
  bounds: KeyHolderScanBounds;
}

/** The match for one worker result, or `null` when the key can't read the leg. */
export function matchOf(
  leg: SourceLeg,
  result: KeyHolderLegResult,
): KeyHolderMatch | null {
  if (!result.ok || result.read === 'no') return null;
  const party = result.partyRole ? { partyRole: result.partyRole } : {};
  if (result.read === 'over-limit') {
    return result.mediatorIndex !== undefined
      ? {
          leg,
          role: 'mediator',
          roleIndex: result.mediatorIndex,
          read: 'over-limit',
          ...party,
        }
      : { leg, role: 'auditor', read: 'over-limit', ...party };
  }
  const v = result.leg;
  return {
    leg,
    role: v.role === 'Mediator' ? 'mediator' : 'auditor',
    ...(v.roleIndex !== undefined ? { roleIndex: v.roleIndex } : {}),
    read: 'yes',
    values: v,
    ...party,
  };
}

/**
 * Reads one leg as an auditor or mediator without an amount limit (`maxAmount: null`), for a
 * leg first read as over the limit. `maxAssetId` stays the key's bound. `null` when the key
 * can't read the leg.
 */
export async function readLegUnbounded({
  dart,
  legBytes,
  maxAssetId,
}: {
  dart: Pick<DartApi, 'decryptLegAsKeyHolder'>;
  legBytes: Uint8Array;
  maxAssetId: number | null | undefined;
}): Promise<DecryptedLegValues | null> {
  return dart.decryptLegAsKeyHolder({
    legBytes,
    maxAmount: null,
    maxAssetId: maxAssetId ?? null,
  });
}

export async function scanKeyHolderLegs({
  pages,
  dart,
  bounds: startBounds,
  rereadMaxAssetId,
  onProgress,
  signal,
}: {
  pages: LegPages;
  dart: Pick<DartApi, 'readLegsAsKeyHolder'>;
  bounds: KeyHolderScanBounds;
  /** Reads `nextAssetId - 1` again, after an `AssetMismatch`. */
  rereadMaxAssetId?: () => Promise<number | null>;
  onProgress?: (p: ScanProgress) => void;
  signal?: AbortSignal;
}): Promise<KeyHolderScanResult> {
  const matched: KeyHolderMatch[] = [];
  let bounds = { ...startBounds };
  let reread = false;

  const read = async (legs: SourceLeg[]): Promise<KeyHolderLegResult[]> => {
    if (legs.length === 0) return [];
    const { results } = await dart.readLegsAsKeyHolder({
      legs: legs.map((l) => l.bytes),
      maxAmount: bounds.maxAmount,
      maxAssetId: bounds.maxAssetId,
    });
    signal?.throwIfAborted();
    assertSameLength(results, legs);
    return results;
  };

  const totals = await forEachLegChunk({
    pages,
    chunkSize: KEY_HOLDER_CHUNK,
    signal,
    onProgress,
    onChunk: async (chunk) => {
      const results = await read(chunk);
      // A mediator's leg of an asset newer than the bound: re-read the bound once, retry once.
      const mismatched = results.flatMap((r, i) =>
        !r.ok && r.code === 'AssetMismatch' ? [i] : [],
      );
      if (mismatched.length > 0 && rereadMaxAssetId) {
        if (!reread) {
          reread = true;
          bounds = { ...bounds, maxAssetId: await rereadMaxAssetId() };
          signal?.throwIfAborted();
        }
        const retried = await read(mismatched.map((i) => chunk[i]));
        mismatched.forEach((i, j) => {
          results[i] = retried[j];
        });
      }
      let unreadable = 0;
      let found = 0;
      results.forEach((result, i) => {
        if (!result.ok) {
          unreadable += 1;
          return;
        }
        const match = matchOf(chunk[i], result);
        if (match) {
          matched.push(match);
          found += 1;
        }
      });
      return { unreadable, found };
    },
  });

  return {
    matched,
    scanned: totals.scanned,
    unreadable: totals.unreadable,
    cursor: totals.cursor,
    complete: totals.complete,
    ...(totals.lastEventId !== undefined
      ? { lastEventId: totals.lastEventId }
      : {}),
    bounds,
  };
}
