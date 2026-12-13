/**
 * `useStateRecovery` run by run: nothing is written until every asset has run, so a cancelled
 * run or one dropped by a key switch writes nothing and records no transfer. A cancelled password
 * prompt ends the run quietly; one asset's failure doesn't stop the others; a Lock does. The
 * transfers step runs after the writes and its failure undoes none of them.
 */

import type { RecoveryFinding } from '@/services/confidential/stateRecovery';
import type { HostlessHook } from '@/test/hostlessRoot';
import { renderHostlessHook } from '@/test/hostlessRoot';
import { PasswordEntryCancelledError } from '@/utils/error';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const A = { publicKey: '0x' + 'aa'.repeat(32), alias: 'A' };
const B = { publicKey: '0x' + 'bb'.repeat(32), alias: 'B' };

vi.mock('@/services/confidential/dartWorkerClient', async () => {
  const { fakeUnlockSource } = await import('@/test/fakeWorker');
  return { dartWorker: fakeUnlockSource() };
});
type Worker = ReturnType<typeof import('@/test/fakeWorker').fakeUnlockSource>;
const worker = async () =>
  (await import('@/services/confidential/dartWorkerClient'))
    .dartWorker as unknown as Worker;

const key = vi.hoisted(() => ({
  selected: null as { publicKey: string; alias: string } | null,
  executeWithKey: null as unknown,
}));
/** What the run changed outside the hook, in order. */
const effects = vi.hoisted(() => [] as string[]);
const stable = vi.hoisted(() => ({
  polymesh: { polkadotApi: {}, genesisHash: '0xgen' },
  indexer: { client: {}, lastProcessedHeight: 10 },
  asset: {
    refreshRegisteredAssets: async () => {
      effects.push('refresh');
    },
    checkStateHealth: async (ids: string[]) => {
      effects.push(`health ${ids.join(',')}`);
    },
  },
  settlement: {
    recordDiscoveredTransfers: (account: string, found: unknown[]) =>
      effects.push(`record ${found.length} for ${account}`),
  },
}));
vi.mock('@/hooks/useConfidentialKey', () => ({
  useConfidentialKey: () => ({
    selectedKey: key.selected,
    executeWithKey: key.executeWithKey,
  }),
}));
vi.mock('@/hooks/usePolymesh', () => ({ usePolymesh: () => stable.polymesh }));
vi.mock('@/hooks/useIndexer', () => ({ useIndexer: () => stable.indexer }));
vi.mock('@/hooks/useAsset', () => ({ useAsset: () => stable.asset }));
vi.mock('@/hooks/useSettlement', () => ({
  useSettlement: () => stable.settlement,
}));

// The worker holds the run's key, as the real check asks it.
vi.mock('@/services/confidential/dartApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/confidential/dartApi')>()),
  assertWorkerHolds: async (
    _dart: unknown,
    account: string,
    message: string,
  ) => {
    const { dartWorker } = await import(
      '@/services/confidential/dartWorkerClient'
    );
    if (dartWorker.unlockedAccount() !== account) throw new Error(message);
  },
}));
vi.mock('@/services/confidential/finalizedBlock', () => ({
  readFinalizedBlock: async () => ({ number: 5, hash: '0xf5' }),
}));
vi.mock('@/services/confidential/chainUpdateSource', () => ({
  chainUpdateSource: () => ({}),
}));

/** Each asset's recovery waits for the test. */
const recoveries = vi.hoisted(
  () =>
    [] as {
      assetId: string;
      resolve: (f: RecoveryFinding) => void;
      reject: (e: unknown) => void;
    }[],
);
const applied = vi.hoisted(
  () => [] as { assetId: string; confirmed: boolean }[],
);
const applyResult = vi.hoisted(() => ({
  kind: 'saved' as 'saved' | 'needs-confirmation',
}));
vi.mock('@/services/confidential/stateRecovery', () => ({
  recoverAccountState: (p: { assetId: string }) =>
    new Promise((resolve, reject) =>
      recoveries.push({ assetId: p.assetId, resolve, reject }),
    ),
  applyRecovery: (p: { assetId: string; confirmed?: boolean }) => {
    applied.push({ assetId: p.assetId, confirmed: p.confirmed === true });
    effects.push(`write ${p.assetId}`);
    return p.confirmed
      ? { kind: 'saved' }
      : applyResult.kind === 'saved'
        ? { kind: 'saved' }
        : { kind: 'needs-confirmation', danger: 'diverged' };
  },
}));
const transfers = vi.hoisted(() => ({ fail: null as Error | null }));
vi.mock('@/services/confidential/transferScan', () => ({
  runTransferScan: async () => {
    if (transfers.fail) throw transfers.fail;
    return {
      result: { scanned: 4, found: [{}] },
      discovered: [{ settlementId: '0x01', roles: ['receiver'] }],
      stored: { legs: [] },
      resumed: false,
    };
  },
  mergeChainScan: () => ({ discovered: [] }),
}));
vi.mock('@/services/confidential/chainLegScan', () => ({
  scanChainOpenLegs: async () => ({ scanned: 0, found: [], complete: true }),
}));

const found = (): RecoveryFinding =>
  ({
    kind: 'found',
    relation: 'behind',
    replayed: 2,
    replayedFrom: { indexer: 2, chain: 0 },
    sourcesUsed: ['indexer'],
    finalizedBlock: 5,
    startedFrom: 'registration',
    startLeafIndex: '1',
    recovered: {
      commitment: '0xc',
      nullifier: '0xn',
      leafIndex: '7',
      balance: '30',
    },
    snapshot: {},
  }) as unknown as RecoveryFinding;
const locked = (): RecoveryFinding =>
  ({
    kind: 'incomplete',
    reason: 'locked',
    progress: { replayed: 1 },
  }) as unknown as RecoveryFinding;

type Recovery = ReturnType<
  typeof import('../useStateRecovery').useStateRecovery
>;

describe('useStateRecovery: a run', () => {
  let w: Worker;
  let hook: HostlessHook<Recovery>;
  let prompt: 'answer' | 'cancel';

  const view = () => hook.current().view;
  const statusOf = (assetId: string) =>
    view()?.assets.find((a) => a.assetId === assetId)?.status;
  /** Starts a run of `assetIds`; `done` ends with it. */
  const start = async (assetIds: string[]) => {
    let done!: Promise<void>;
    await act(async () => {
      done = hook.current().start({
        assetIds,
        mode: 'recover',
        useIndexer: true,
      });
    });
    return { done };
  };
  const settle = (p: Promise<unknown>) => act(async () => void (await p));
  const recovery = (assetId: string) =>
    recoveries.find((r) => r.assetId === assetId)!;

  beforeEach(async () => {
    const { fakeExecuteWithKey } = await import('@/test/fakeWorker');
    w = await worker();
    w.set(null);
    key.selected = A;
    prompt = 'answer';
    const run = fakeExecuteWithKey(w, {
      account: () => key.selected?.publicKey ?? null,
      keepUnlocked: () => true,
    });
    key.executeWithKey = (args: Parameters<typeof run>[0]) =>
      prompt === 'cancel'
        ? Promise.reject(new PasswordEntryCancelledError())
        : run(args);
    effects.length = 0;
    recoveries.length = 0;
    applied.length = 0;
    applyResult.kind = 'saved';
    transfers.fail = null;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { useStateRecovery } = await import('../useStateRecovery');
    hook = await renderHostlessHook(useStateRecovery);
  });
  afterEach(async () => {
    await hook.unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('writes nothing until every asset has run, then looks for the transfers', async () => {
    const { done } = await start(['1', '2']);
    await act(async () => recovery('1').resolve(found()));
    expect(statusOf('1')).toBe('done');
    expect(statusOf('2')).toBe('running');
    expect(effects).toEqual([]);

    await act(async () => recovery('2').resolve(found()));
    await settle(done);
    expect(effects).toEqual([
      'write 1',
      'write 2',
      'refresh',
      'health 1,2',
      `record 1 for ${A.publicKey}`,
    ]);
    expect(view()?.transfers).toMatchObject({ scanned: 4, mine: 1 });
    expect(view()?.running).toBe(false);
  });

  it('Cancel mid-run: nothing is written and no transfer recorded', async () => {
    const { done } = await start(['1', '2']);
    await act(async () => recovery('1').resolve(found()));
    await act(async () => hook.current().cancel());
    await act(async () => recovery('2').resolve(found()));
    await settle(done);
    expect(effects).toEqual([]);
    expect(view()?.running).toBe(false);
  });

  it('Cancel stops the run before the next asset', async () => {
    const { done } = await start(['1', '2']);
    await act(async () => hook.current().cancel());
    await act(async () => recovery('1').resolve(found()));
    await settle(done);
    expect(recoveries.map((r) => r.assetId)).toEqual(['1']);
    expect(effects).toEqual([]);
  });

  it('another key selected mid-run: the run is dropped and writes nothing', async () => {
    const { done } = await start(['1']);
    key.selected = B;
    await hook.rerender();
    expect(view()).toBeNull();
    await act(async () => recovery('1').resolve(found()));
    await settle(done);
    expect(effects).toEqual([]);
    expect(view()).toBeNull();
    // Nothing of A's run can be confirmed under B.
    await act(async () => hook.current().confirm('1'));
    expect(applied).toEqual([]);
  });

  it('a cancelled password prompt ends the run quietly', async () => {
    prompt = 'cancel';
    const { done } = await start(['1']);
    await settle(done);
    expect(view()).toBeNull();
    expect(recoveries).toEqual([]);
  });

  it('an asset that fails shows its error; the next asset still runs', async () => {
    const { done } = await start(['1', '2']);
    await act(async () => recovery('1').reject(new Error('node gone')));
    await act(async () => recovery('2').resolve(found()));
    await settle(done);
    expect(view()?.assets[0]).toMatchObject({
      status: 'error',
      error: 'node gone',
    });
    expect(applied.map((a) => a.assetId)).toEqual(['2']);
  });

  it('a Lock during the run stops the assets after it', async () => {
    const { done } = await start(['1', '2']);
    await act(async () => recovery('1').resolve(locked()));
    await settle(done);
    expect(recoveries.map((r) => r.assetId)).toEqual(['1']);
    expect(statusOf('2')).toBe('waiting');
    expect(effects).toEqual([]);
  });

  it('a failed transfers step keeps what was written, and can be retried', async () => {
    transfers.fail = new Error('indexer down');
    const { done } = await start(['1']);
    await act(async () => recovery('1').resolve(found()));
    await settle(done);
    expect(applied.map((a) => a.assetId)).toEqual(['1']);
    expect(view()?.transfersError).toBe('indexer down');

    transfers.fail = null;
    await settle(hook.current().retryTransfers());
    expect(view()?.transfersError).toBeUndefined();
    expect(view()?.transfers).toMatchObject({ mine: 1 });
  });

  it('a replacement waits for the user’s confirmation', async () => {
    applyResult.kind = 'needs-confirmation';
    const { done } = await start(['1']);
    await act(async () => recovery('1').resolve(found()));
    await settle(done);
    expect(view()?.assets[0]?.apply).toEqual({
      kind: 'needs-confirmation',
      danger: 'diverged',
    });
    // Not saved yet: the rows are not reloaded.
    expect(effects).not.toContain('refresh');

    await settle(hook.current().confirm('1'));
    expect(applied.at(-1)).toEqual({ assetId: '1', confirmed: true });
    expect(view()?.assets[0]?.apply).toEqual({ kind: 'saved' });
    expect(effects.slice(-2)).toEqual(['refresh', 'health 1']);
  });
});
