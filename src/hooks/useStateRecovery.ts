/**
 * Runs state recovery (`recoverAccountState`, then `applyRecovery`) for the selected key over a
 * list of assets, and then looks for the transfers the account has not acted on
 * (`docs/RECOVERY.md` step 4).
 *
 * The run is bound to the key selected when it starts: the worker must hold that key, and a
 * change of key or network drops the run and everything it kept. One password prompt covers the
 * run (`executeWithKey`); a cancelled prompt ends it quietly. The assets run one after another
 * and share one finalized block and one chain index. Nothing is written until every asset has
 * run: a cancelled run writes nothing (the fixes of `resolveAccountStates` excepted). The verified
 * progress of an asset that could not finish is kept in memory for Continue, never stored.
 *
 * What the view holds is plain values: no bigint, no state bytes, no amounts but the recovered
 * balance of a saved state.
 */

import type {
  ApplyView,
  FindingView,
  RecoveryMode,
  TransfersView,
} from '@/components/recovery/recoveryCopy';
import { useAsset } from '@/hooks/useAsset';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useIndexer } from '@/hooks/useIndexer';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useSettlement } from '@/hooks/useSettlement';
import { useSingleFlight } from '@/hooks/useSingleFlight';
import { scanChainOpenLegs } from '@/services/confidential/chainLegScan';
import type { ChainUpdateSource } from '@/services/confidential/chainUpdateSource';
import { chainUpdateSource } from '@/services/confidential/chainUpdateSource';
import type { DartApi } from '@/services/confidential/dartApi';
import { assertWorkerHolds } from '@/services/confidential/dartApi';
import type { FinalizedBlock } from '@/services/confidential/finalizedBlock';
import { readFinalizedBlock } from '@/services/confidential/finalizedBlock';
import type {
  RecoveryFinding,
  RecoveryProgress,
  RecoveryStep,
} from '@/services/confidential/stateRecovery';
import {
  applyRecovery,
  recoverAccountState,
} from '@/services/confidential/stateRecovery';
import {
  mergeChainScan,
  runTransferScan,
} from '@/services/confidential/transferScan';
import type { IndexerClient } from '@/services/indexer';
import { getErrorMessage, isPasswordEntryCancelled } from '@/utils/error';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface AssetRecoveryView {
  assetId: string;
  status: 'waiting' | 'running' | 'done' | 'error';
  step?: RecoveryStep['step'];
  source?: 'indexer' | 'chain';
  replayed: number;
  blocksRead?: number;
  blocksKnown?: number;
  finding?: FindingView;
  apply?: ApplyView;
  error?: string;
}

interface RecoveryRunView {
  mode: RecoveryMode;
  /** The indexer was used (false: the chain alone). */
  usedIndexer: boolean;
  running: boolean;
  assets: AssetRecoveryView[];
  transfers?: TransfersView;
  transfersError?: string;
  error?: string;
}

/** A finding as plain values. */
function findingView(finding: RecoveryFinding): FindingView {
  switch (finding.kind) {
    case 'found':
      return {
        kind: 'found',
        relation: finding.relation,
        ...(finding.behindBy !== undefined
          ? { behindBy: finding.behindBy }
          : {}),
        replayed: finding.replayed,
        replayedFrom: { ...finding.replayedFrom },
        sourcesUsed: [...finding.sourcesUsed],
        finalizedBlock: finding.finalizedBlock,
        startedFrom: finding.startedFrom,
        startLeafIndex: finding.startLeafIndex,
        commitment: finding.recovered.commitment,
        nullifier: finding.recovered.nullifier,
        leafIndex: finding.recovered.leafIndex,
        balance: finding.recovered.balance,
      };
    case 'incomplete':
      return {
        kind: 'incomplete',
        reason: finding.reason,
        ...(finding.detail ? { detail: finding.detail } : {}),
        ...(finding.pruned ? { pruned: { ...finding.pruned } } : {}),
        replayed: finding.progress.replayed,
      };
    default:
      return { kind: finding.kind };
  }
}

interface RunContext {
  account: string;
  genesisHash: string;
  mode: RecoveryMode;
  indexer: IndexerClient | null;
  lastProcessedHeight: number | null;
  finalized?: FinalizedBlock;
  chainSource?: ChainUpdateSource;
}

export function useStateRecovery(): {
  view: RecoveryRunView | null;
  start: (args: {
    assetIds: string[];
    mode: RecoveryMode;
    useIndexer: boolean;
  }) => Promise<void>;
  continueAsset: (assetId: string) => Promise<void>;
  confirm: (assetId: string) => Promise<void>;
  cancel: () => void;
  reset: () => void;
  /** Looks for the open transfers again, after a failure. */
  retryTransfers: () => Promise<void>;
} {
  const { polkadotApi, genesisHash } = usePolymesh();
  const { selectedKey, executeWithKey } = useConfidentialKey();
  const { client, lastProcessedHeight } = useIndexer();
  const { refreshRegisteredAssets, checkStateHealth } = useAsset();
  const { recordDiscoveredTransfers } = useSettlement();
  const accountKey = selectedKey?.publicKey ?? null;

  const [view, setView] = useState<RecoveryRunView | null>(null);
  const flight = useSingleFlight();
  const context = useRef<RunContext | null>(null);
  /** Per asset: the full finding (for Replace) and the progress (for Continue). */
  const findings = useRef(new Map<string, RecoveryFinding>());
  /** Bumped by each run and by `reset`: a run marks the view idle only while it is the last. */
  const runSeq = useRef(0);

  const reset = useCallback(() => {
    // The run is dropped: a new one may start before it ends.
    flight.cancel({ release: true });
    runSeq.current++;
    context.current = null;
    findings.current = new Map();
    setView(null);
  }, [flight]);

  // Another key or network: nothing of the last run is kept.
  useEffect(() => reset, [accountKey, genesisHash, reset]);

  const patchAsset = useCallback(
    (assetId: string, patch: Partial<AssetRecoveryView>) => {
      setView((v) =>
        v
          ? {
              ...v,
              assets: v.assets.map((a) =>
                a.assetId === assetId ? { ...a, ...patch } : a,
              ),
            }
          : v,
      );
    },
    [],
  );

  /** Recovers `assetIds` in turn inside one keyed operation; returns the findings. */
  const runAssets = useCallback(
    async (
      ctx: RunContext,
      assetIds: string[],
      signal: AbortSignal,
      resume?: RecoveryProgress,
    ): Promise<Map<string, RecoveryFinding>> => {
      if (!polkadotApi) throw new Error('Not connected to the chain.');
      const out = new Map<string, RecoveryFinding>();
      let current = assetIds[0];
      const onStep = (s: RecoveryStep) => {
        if (signal.aborted) return;
        patchAsset(current, {
          step: s.step,
          ...(s.step === 'replay'
            ? { source: s.source, replayed: s.replayed }
            : {}),
          ...(s.step === 'chain-index'
            ? { blocksRead: s.blocksRead, blocksKnown: s.blocksKnown }
            : {}),
        });
      };
      await executeWithKey({
        operation: async (dart: DartApi) => {
          await assertWorkerHolds(
            dart,
            ctx.account,
            'Another key was selected: recovery stopped.',
          );
          ctx.finalized ??= await readFinalizedBlock(polkadotApi);
          ctx.chainSource ??= chainUpdateSource({
            polkadotApi,
            finalized: ctx.finalized,
            onProgress: (p) =>
              onStep({
                step: 'chain-index',
                blocksRead: p.blocksRead,
                blocksKnown: p.blocksKnown,
              }),
          });
          for (const assetId of assetIds) {
            if (signal.aborted) break;
            current = assetId;
            patchAsset(assetId, { status: 'running', error: undefined });
            try {
              const finding = await recoverAccountState({
                polkadotApi,
                dart,
                genesisHash: ctx.genesisHash,
                accountPublicKey: ctx.account,
                assetId,
                mode: ctx.mode,
                indexer: ctx.indexer,
                resume,
                finalized: ctx.finalized,
                chainSource: ctx.chainSource,
                onProgress: onStep,
                signal,
              });
              out.set(assetId, finding);
              patchAsset(assetId, {
                status: 'done',
                finding: findingView(finding),
              });
              // The key locked: the other assets can't run either.
              if (
                finding.kind === 'incomplete' &&
                finding.reason === 'locked'
              ) {
                break;
              }
            } catch (e) {
              if (signal.aborted) throw e;
              console.warn('[Recovery] an asset failed:', getErrorMessage(e));
              patchAsset(assetId, {
                status: 'error',
                error: getErrorMessage(e),
              });
            }
          }
        },
      });
      return out;
    },
    [polkadotApi, executeWithKey, patchAsset],
  );

  /** Writes what the run found, and refreshes the asset list and its health. */
  const applyAll = useCallback(
    async (ctx: RunContext, found: Map<string, RecoveryFinding>) => {
      const changed: string[] = [];
      for (const [assetId, finding] of found) {
        findings.current.set(assetId, finding);
        if (finding.kind !== 'found') continue;
        const result = applyRecovery({
          finding,
          accountPublicKey: ctx.account,
          assetId,
          mode: ctx.mode,
        });
        patchAsset(assetId, {
          apply:
            result.kind === 'needs-confirmation'
              ? { kind: result.kind, danger: result.danger }
              : { kind: result.kind },
        });
        if (result.kind === 'saved') changed.push(assetId);
      }
      if (changed.length > 0) {
        await refreshRegisteredAssets();
        await checkStateHealth(changed);
      }
      return changed;
    },
    [patchAsset, refreshRegisteredAssets, checkStateHealth],
  );

  /** Step 4: the transfers the account has not acted on. A failure here undoes nothing. */
  const findTransfers = useCallback(
    async (ctx: RunContext, signal: AbortSignal) => {
      if (!polkadotApi) return;
      try {
        const transfers = await executeWithKey({
          operation: async (dart: DartApi): Promise<TransfersView> => {
            await assertWorkerHolds(
              dart,
              ctx.account,
              'Another key was selected.',
            );
            if (ctx.indexer && ctx.lastProcessedHeight !== null) {
              const { result, discovered, stored, resumed } =
                await runTransferScan({
                  client: ctx.indexer,
                  polkadotApi,
                  dart,
                  genesisHash: ctx.genesisHash,
                  accountPublicKey: ctx.account,
                  lastProcessedHeight: ctx.lastProcessedHeight,
                  signal,
                });
              if (!signal.aborted) {
                recordDiscoveredTransfers(ctx.account, discovered);
              }
              return {
                scanned: result.scanned,
                mine: result.found.length,
                chainOnly: false,
                complete: true,
                ...(resumed ? { known: stored.legs.length } : {}),
              };
            }
            const at =
              ctx.finalized?.hash ??
              (await readFinalizedBlock(polkadotApi)).hash;
            const result = await scanChainOpenLegs({
              polkadotApi,
              dart,
              at,
              signal,
            });
            if (!signal.aborted) {
              const { discovered } = mergeChainScan({
                genesisHash: ctx.genesisHash,
                accountPublicKey: ctx.account,
                found: result.found,
              });
              recordDiscoveredTransfers(ctx.account, discovered);
            }
            return {
              scanned: result.scanned,
              mine: result.found.length,
              chainOnly: true,
              complete: result.complete,
            };
          },
        });
        if (!signal.aborted) {
          setView((v) =>
            v ? { ...v, transfers, transfersError: undefined } : v,
          );
        }
      } catch (e) {
        if (signal.aborted || isPasswordEntryCancelled(e)) return;
        setView((v) => (v ? { ...v, transfersError: getErrorMessage(e) } : v));
      }
    },
    [polkadotApi, executeWithKey, recordDiscoveredTransfers],
  );

  const finish = useCallback(
    async (
      ctx: RunContext,
      found: Map<string, RecoveryFinding>,
      signal: AbortSignal,
    ) => {
      if (signal.aborted) return;
      await applyAll(ctx, found);
      if (signal.aborted) return;
      const anyOk = [...found.values()].some((f) => f.kind === 'found');
      if (anyOk) await findTransfers(ctx, signal);
    },
    [applyAll, findTransfers],
  );

  const start = useCallback(
    async ({
      assetIds,
      mode,
      useIndexer,
    }: {
      assetIds: string[];
      mode: RecoveryMode;
      useIndexer: boolean;
    }) => {
      if (!polkadotApi || !genesisHash || !accountKey) return;
      await flight.run(async (signal) => {
        const mine = ++runSeq.current;
        const indexer = useIndexer ? client : null;
        const ctx: RunContext = {
          account: accountKey,
          genesisHash,
          mode,
          indexer,
          lastProcessedHeight,
        };
        context.current = ctx;
        findings.current = new Map();
        setView({
          mode,
          usedIndexer: !!indexer,
          running: true,
          assets: assetIds.map((assetId) => ({
            assetId,
            status: 'waiting',
            replayed: 0,
          })),
        });
        try {
          const found = await runAssets(ctx, assetIds, signal);
          await finish(ctx, found, signal);
        } catch (e) {
          if (signal.aborted || isPasswordEntryCancelled(e)) {
            if (!signal.aborted) setView(null);
            return;
          }
          setView((v) => (v ? { ...v, error: getErrorMessage(e) } : v));
        } finally {
          // A run dropped by `reset` ends late: the next run's state is not its to change.
          if (runSeq.current === mine) {
            setView((v) => (v ? { ...v, running: false } : v));
          }
        }
      });
    },
    [
      polkadotApi,
      genesisHash,
      accountKey,
      flight,
      client,
      lastProcessedHeight,
      runAssets,
      finish,
    ],
  );

  const continueAsset = useCallback(
    async (assetId: string) => {
      const ctx = context.current;
      if (!ctx || ctx.account !== accountKey) return;
      await flight.run(async (signal) => {
        const mine = ++runSeq.current;
        const previous = findings.current.get(assetId);
        const resume =
          previous?.kind === 'incomplete' ? previous.progress : undefined;
        setView((v) => (v ? { ...v, running: true, error: undefined } : v));
        patchAsset(assetId, { apply: undefined, finding: undefined });
        try {
          const found = await runAssets(ctx, [assetId], signal, resume);
          await finish(ctx, found, signal);
        } catch (e) {
          if (signal.aborted || isPasswordEntryCancelled(e)) return;
          setView((v) => (v ? { ...v, error: getErrorMessage(e) } : v));
        } finally {
          // A run dropped by `reset` ends late: the next run's state is not its to change.
          if (runSeq.current === mine) {
            setView((v) => (v ? { ...v, running: false } : v));
          }
        }
      });
    },
    [accountKey, flight, runAssets, finish, patchAsset],
  );

  const confirm = useCallback(
    async (assetId: string) => {
      const ctx = context.current;
      const finding = findings.current.get(assetId);
      if (!ctx || finding?.kind !== 'found' || ctx.account !== accountKey)
        return;
      const result = applyRecovery({
        finding,
        accountPublicKey: ctx.account,
        assetId,
        mode: 'recover',
        confirmed: true,
      });
      patchAsset(assetId, {
        apply:
          result.kind === 'needs-confirmation'
            ? { kind: result.kind, danger: result.danger }
            : { kind: result.kind },
      });
      if (result.kind === 'saved') {
        await refreshRegisteredAssets();
        await checkStateHealth([assetId]);
      }
    },
    [accountKey, patchAsset, refreshRegisteredAssets, checkStateHealth],
  );

  const cancel = useCallback(() => flight.cancel(), [flight]);

  const retryTransfers = useCallback(async () => {
    const ctx = context.current;
    if (!ctx || ctx.account !== accountKey) return;
    await flight.run(async (signal) => {
      const mine = ++runSeq.current;
      setView((v) =>
        v ? { ...v, running: true, transfersError: undefined } : v,
      );
      try {
        await findTransfers(ctx, signal);
      } finally {
        if (runSeq.current === mine) {
          setView((v) => (v ? { ...v, running: false } : v));
        }
      }
    });
  }, [accountKey, flight, findTransfers]);

  return {
    view,
    start,
    continueAsset,
    confirm,
    cancel,
    reset,
    retryTransfers,
  };
}
