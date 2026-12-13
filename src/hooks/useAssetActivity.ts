/**
 * The selected account's activity for one asset (`walkAccountHistory`), rebuilt from its key,
 * the chain, and the indexer's public updates.
 *
 * The registration is read from the chain (`findChainRegistration`): the account's public key is
 * never sent to the indexer. Each update is checked against the chain's leaf before it is applied.
 *
 * Decrypted rows live in memory only, never in localStorage or sessionStorage. The cache
 * (`activityCache.ts`) follows the worker: it is emptied the moment the account is locked, with or
 * without this hook mounted, and keeps nothing while the account is locked. What is on screen
 * follows the worker too (`activityScreen.ts`): a lock clears the rows, also during a load, and a
 * load's rows are shown only if the account was still unlocked at its last step (true for a
 * one-operation unlock, which locks after it). A walk is kept only up
 * to its last final row (`settled`): each load replays the rows from blocks above the finalized
 * head, so a row from a retracted block disappears and a "not final yet" mark clears. Nothing here
 * changes the saved account state.
 *
 * The registration's public leaf index is saved on this device once found
 * (`registrationLeafStorage.ts`), so the chain's leaves are searched at most once per network,
 * account and asset.
 */

import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useIndexer } from '@/hooks/useIndexer';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useResetScope } from '@/hooks/useResetScope';
import type {
  ActivityRow,
  HistoryCheckpoint,
  HistoryEnd,
  HistoryRegistration,
  HistorySettled,
} from '@/services/confidential/accountHistory';
import {
  HistoryUnavailableError,
  walkAccountHistory,
} from '@/services/confidential/accountHistory';
import {
  chainLeavesReader,
  findChainRegistration,
} from '@/services/confidential/chainRegistration';
import { assertWorkerHolds } from '@/services/confidential/dartApi';
import { dartWorker } from '@/services/confidential/dartWorkerClient';
import { readFinalizedBlock } from '@/services/confidential/finalizedBlock';
import { indexerUpdateSource } from '@/services/confidential/updateSource';
import { isTransportFailure } from '@/services/indexer';
import {
  createActivityCache,
  ownerKey,
} from '@/services/session/activityCache';
import type { ActivityState } from '@/services/session/activityScreen';
import { createActivityScreen } from '@/services/session/activityScreen';
import {
  loadRegistrationLeaf,
  saveRegistrationLeaf,
} from '@/services/storage/registrationLeafStorage';
import { getErrorMessage, isPasswordEntryCancelled } from '@/utils/error';
import { useCallback, useState, useSyncExternalStore } from 'react';

interface CachedWalk {
  registration: HistoryRegistration;
  /** Every row shown: the settled ones first, then those above the finalized head. */
  rows: ActivityRow[];
  /** Where the rows end (for the comparison with the saved state). */
  checkpoint: HistoryCheckpoint;
  /** Where the next load resumes; `null` replays from the registration. */
  settled: HistorySettled | null;
  end: HistoryEnd;
}

/** Module-level, in memory, emptied on lock by the worker's own notification. */
const walks = createActivityCache<CachedWalk>(dartWorker);

export function useAssetActivity(assetId: string | null): {
  load: () => Promise<void>;
  state: ActivityState;
  /** Oldest first. */
  rows: ActivityRow[];
  end: HistoryEnd | null;
  /** The commitment the list ends at. */
  commitment: string | null;
  error: string | null;
} {
  const { client, refresh } = useIndexer();
  const { polkadotApi, genesisHash } = usePolymesh();
  const { selectedKey, executeWithKey } = useConfidentialKey();
  const account = selectedKey?.publicKey ?? null;
  const owner = account && genesisHash ? ownerKey(genesisHash, account) : null;
  const cacheKey = owner && assetId !== null ? `${owner}:${assetId}` : null;

  // One per section; it follows the worker itself (a lock clears the rows, also mid-load).
  const [screen] = useState(() => createActivityScreen<CachedWalk>(dartWorker));
  const { walk, state, error } = useSyncExternalStore(
    screen.subscribe,
    screen.getSnapshot,
  );

  // Another key, network or asset: drop what was decrypted for the last one, and render none
  // of it before that.
  const current = useResetScope(() => {
    walks.keepFor(owner);
    const cached =
      owner && account && cacheKey
        ? walks.get(owner, account, cacheKey)
        : undefined;
    screen.reset(account, cached);
  }, [screen, owner, account, cacheKey]);
  const shown = current ? walk : null;

  const run = useCallback(async () => {
    if (
      !client ||
      !polkadotApi ||
      !genesisHash ||
      !account ||
      !owner ||
      !cacheKey ||
      assetId === null
    )
      return;
    const token = screen.begin();
    if (token === null) return;
    const boundAccount = account;
    const boundOwner = owner;
    const boundKey = cacheKey;
    const boundGenesis = genesisHash;
    const boundAsset = assetId;
    const previous = walks.get(boundOwner, boundAccount, boundKey);
    try {
      const outcome = await executeWithKey({
        operation: async (dart) => {
          await assertWorkerHolds(
            dart,
            boundAccount,
            'Another key was selected.',
          );
          let registration = previous?.registration;
          if (!registration) {
            const found = await findChainRegistration({
              polkadotApi,
              dart,
              assetId: Number(boundAsset),
              accountPublicKey: boundAccount,
              knownLeafIndex: loadRegistrationLeaf(
                boundGenesis,
                boundAccount,
                boundAsset,
              ),
            });
            if (found.kind === 'not-registered') {
              return { kind: 'not-registered' as const };
            }
            if (found.kind === 'not-found') {
              return { kind: 'not-found' as const, complete: found.complete };
            }
            registration = found.registration;
            // Public data; checked against the chain before each use.
            saveRegistrationLeaf(
              boundGenesis,
              boundAccount,
              boundAsset,
              registration.leafIndex,
            );
          }
          const finalized = await readFinalizedBlock(polkadotApi);
          const result = await walkAccountHistory({
            source: indexerUpdateSource(client),
            dart,
            chainLeaves: chainLeavesReader(polkadotApi),
            assetId: Number(boundAsset),
            registration,
            resume: previous?.settled?.checkpoint,
            finalizedNumber: finalized.number,
          });
          // The last step: a Lock before this point hides the result; a one-operation unlock
          // locks after it.
          const held = screen.held(boundAccount);
          return { kind: 'walked' as const, registration, result, held };
        },
      });
      if (outcome.kind === 'not-registered') {
        screen.end(token, { kind: 'state', state: 'not-registered' });
        return;
      }
      if (outcome.kind === 'not-found') {
        screen.end(token, {
          kind: 'state',
          state: outcome.complete ? 'mismatch' : 'registration-too-far',
        });
        return;
      }
      const { registration, result, held } = outcome;
      // A resumed walk replaces the rows after the settled ones.
      const base =
        previous?.settled && result.settled
          ? previous.rows.slice(0, previous.settled.rows)
          : [];
      const next: CachedWalk = {
        registration,
        rows: [...base, ...result.rows],
        checkpoint: result.checkpoint,
        settled: result.settled
          ? {
              checkpoint: result.settled.checkpoint,
              rows: base.length + result.settled.rows,
            }
          : null,
        end: result.end,
      };
      // Kept only while the account is unlocked: refused after a lock.
      if (held) walks.set(boundOwner, boundAccount, boundKey, next);
      screen.end(token, { kind: 'walk', walk: next, held });
    } catch (e) {
      if (isPasswordEntryCancelled(e)) {
        screen.end(token, { kind: 'cancelled' });
        return;
      }
      if (e instanceof HistoryUnavailableError) {
        screen.end(token, { kind: 'state', state: 'mismatch' });
        return;
      }
      console.warn('[Activity] failed:', e);
      screen.end(token, { kind: 'error', error: getErrorMessage(e) });
      if (isTransportFailure(e)) void refresh();
    }
  }, [
    screen,
    client,
    polkadotApi,
    genesisHash,
    account,
    owner,
    cacheKey,
    assetId,
    executeWithKey,
    refresh,
  ]);

  return {
    load: run,
    state: current ? state : 'idle',
    rows: shown?.rows ?? [],
    end: shown?.end ?? null,
    commitment: shown?.checkpoint.commitment ?? null,
    error: current ? error : null,
  };
}
