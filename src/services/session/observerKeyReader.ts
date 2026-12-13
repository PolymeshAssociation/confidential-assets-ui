/**
 * Key mode of the observer view: what the selected key reads of the rows already on screen.
 * Plain logic behind `useLegDecryption`; no React, no storage.
 *
 * In one keyed operation (one password prompt at most), the visible page's legs go to the
 * worker's `scanLegs` in chunks (role badges; a failed chunk loses only its badges,
 * `scanPage.ts`), and each leg of the open transfer is decrypted as the details dialog does
 * (`decryptEncryptedLegLazily`: as a party, else as an auditor or mediator with the key's
 * bounds). Nothing is fetched again: the bytes are the ones the public view shows. Asset
 * details (public) are read after the keyed operation.
 *
 * What is shown follows `activityScreen`'s rules, as every other decrypting view does: a lock
 * (or another key unlocked, or a worker crash) clears what was read at once, also during a read;
 * a read whose keys were locked before its last step, or after its keyed operation returned
 * (while asset details load), shows nothing. A one-operation unlock shows its own result. Each
 * read overtakes the one before (another transfer or page); the page's roles shown stay while
 * it runs, the open transfer's legs do not.
 */

import type { DartApi } from '@/services/confidential/dartApi';
import { legBytesFromIndexerHex } from '@/services/confidential/indexerLegBytes';
import type { ScanOutcome } from '@/services/confidential/scanPage';
import { scanPageLegs } from '@/services/confidential/scanPage';
import type { LegDecryptBounds } from '@/services/confidential/settlement';
import {
  NotInvolvedInLegError,
  decryptEncryptedLegLazily,
} from '@/services/confidential/settlement';
import { getErrorMessage, isPasswordEntryCancelled } from '@/utils/error';
import type { UnlockSource } from './activityCache';
import type { ActivityScreenState } from './activityScreen';
import { createActivityScreen } from './activityScreen';

/** One leg of the open transfer, as the key reads it. */
export type ObserverLegRead =
  | {
      ok: true;
      roles: string[];
      assetId: string;
      amount: string;
      sender: string | null;
      receiver: string | null;
    }
  | { ok: false; unreadable: boolean; message: string };

/** What one read found. */
export interface ObserverKeyRead<A> {
  /** The page's legs, in the order of `scan`. */
  pageLegs: readonly { settlementId: string }[];
  /** The key's role in each page leg. */
  scan: readonly ScanOutcome[];
  /** The open transfer the legs belong to (null: none open). */
  settlementId: string | null;
  /** Its legs, by leg ID (empty while a read runs). */
  legs: ReadonlyMap<number, ObserverLegRead>;
  /** Details of the assets of `legs` (null: not found). */
  assets: ReadonlyMap<string, A | null>;
}

type KeyModeDart = Pick<
  DartApi,
  'scanLegs' | 'decryptLegAsParty' | 'decryptLegAsKeyHolder'
>;

export interface ObserverKeyInput {
  /** The visible page's legs. */
  pageLegs: readonly { settlementId: string; encryptedData: string }[];
  /** The open transfer, if any, and its legs. */
  settlementId: string | null;
  legs: readonly { legId: number; encryptedHex: string }[];
}

export interface ObserverKeyDeps<A> {
  executeWithKey<T>(operation: (dart: KeyModeDart) => Promise<T>): Promise<T>;
  getBounds(): Promise<LegDecryptBounds>;
  getAssetDetails(assetId: string): Promise<A | null>;
}

export interface ObserverKeyReader<A> {
  getSnapshot(): ActivityScreenState<ObserverKeyRead<A>>;
  subscribe(listener: () => void): () => void;
  /** Another key (or none), mode or network: clears everything and drops a read running. */
  reset(account: string | null): void;
  /** Reads `input` with `account`'s keys, overtaking a read still running. */
  read(
    account: string,
    input: ObserverKeyInput,
    deps: ObserverKeyDeps<A>,
  ): Promise<void>;
}

export function createObserverKeyReader<A>(
  source: UnlockSource,
): ObserverKeyReader<A> {
  const screen = createActivityScreen<ObserverKeyRead<A>>(source);
  /** The account of what is shown. */
  let shownFor: string | null = null;

  return {
    getSnapshot: screen.getSnapshot,
    subscribe: screen.subscribe,
    reset(account) {
      shownFor = account;
      screen.reset(account, undefined);
    },

    async read(account, input, deps) {
      // The page's roles stay while the next read runs (a lock still clears them).
      const shown = shownFor === account ? screen.getSnapshot().walk : null;
      shownFor = account;
      screen.reset(
        account,
        shown
          ? { ...shown, settlementId: null, legs: new Map(), assets: new Map() }
          : undefined,
      );
      const token = screen.begin();
      if (token === null) return;
      let bounds: Promise<LegDecryptBounds> | null = null;
      const resolveBounds = () => (bounds ??= deps.getBounds());
      try {
        const { scan, legs, held } = await deps.executeWithKey(async (dart) => {
          const scan = await scanPageLegs(
            input.pageLegs.map((l) => legBytesFromIndexerHex(l.encryptedData)),
            (chunk) => dart.scanLegs({ legs: chunk }),
          );
          const legs = new Map<number, ObserverLegRead>();
          for (const leg of input.legs) {
            try {
              const { leg: d } = await decryptEncryptedLegLazily(
                leg.legId,
                legBytesFromIndexerHex(leg.encryptedHex),
                dart,
                { resolveBounds },
              );
              legs.set(leg.legId, {
                ok: true,
                roles: d.roles,
                assetId: d.assetId,
                amount: d.amount,
                sender: d.senderEncryptionKey,
                receiver: d.receiverEncryptionKey,
              });
            } catch (e) {
              legs.set(leg.legId, {
                ok: false,
                unreadable: e instanceof NotInvolvedInLegError,
                message: getErrorMessage(e),
              });
            }
          }
          // The last step: a Lock before this point hides the result; a one-operation unlock
          // locks after it.
          return { scan, legs, held: screen.held(account) };
        });
        // A lock from here on (while asset details load) is not the read's own.
        screen.ended(token);
        const assetIds = new Set<string>();
        for (const d of legs.values()) if (d.ok) assetIds.add(d.assetId);
        const assets = new Map(
          await Promise.all(
            [...assetIds].map(
              async (id) =>
                [id, await deps.getAssetDetails(id).catch(() => null)] as const,
            ),
          ),
        );
        screen.end(token, {
          kind: 'walk',
          walk: {
            pageLegs: input.pageLegs,
            scan,
            settlementId: input.settlementId,
            legs,
            assets,
          },
          held,
        });
      } catch (e) {
        screen.ended(token);
        screen.end(
          token,
          isPasswordEntryCancelled(e)
            ? { kind: 'cancelled' }
            : { kind: 'error', error: getErrorMessage(e) },
        );
      }
    },
  };
}
