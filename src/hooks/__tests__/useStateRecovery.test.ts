/**
 * `useStateRecovery`: a run dropped by `reset` (the dialog closed mid-run) that ends late must
 * not mark the next run as not running.
 */

import { createHostlessRoot } from '@/test/hostlessRoot';
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** Each keyed operation waits for its own release. */
const keyed = vi.hoisted(() => ({ releases: [] as (() => void)[] }));

const stable = vi.hoisted(() => ({
  polymesh: { polkadotApi: {}, genesisHash: '0xgen' },
  key: {
    selectedKey: { publicKey: '0xaa', alias: 'A' },
    // The run's keyed operation: never reads, ends when released.
    executeWithKey: () =>
      new Promise<void>((resolve) => keyed.releases.push(resolve)),
  },
  indexer: { client: null, lastProcessedHeight: null },
  asset: {
    refreshRegisteredAssets: async () => {},
    checkStateHealth: async () => {},
  },
  settlement: { recordDiscoveredTransfers: () => {} },
}));
vi.mock('@/hooks/usePolymesh', () => ({ usePolymesh: () => stable.polymesh }));
vi.mock('@/hooks/useConfidentialKey', () => ({
  useConfidentialKey: () => stable.key,
}));
vi.mock('@/hooks/useIndexer', () => ({ useIndexer: () => stable.indexer }));
vi.mock('@/hooks/useAsset', () => ({ useAsset: () => stable.asset }));
vi.mock('@/hooks/useSettlement', () => ({
  useSettlement: () => stable.settlement,
}));

describe('useStateRecovery', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('a dropped run that ends late leaves the next run running', async () => {
    const { useStateRecovery } = await import('../useStateRecovery');
    let hook: ReturnType<typeof useStateRecovery> | null = null;
    const Probe = () => {
      hook = useStateRecovery();
      return null;
    };
    const root = await createHostlessRoot();
    await root.render(h(Probe));
    const args = {
      assetIds: ['1'],
      mode: 'recover' as const,
      useIndexer: false,
    };

    let first: Promise<void> | null = null;
    await act(async () => {
      first = hook!.start(args);
    });
    expect(hook!.view?.running).toBe(true);
    // The dialog is closed mid-run, opened again, and a new run starts.
    await act(async () => hook!.reset());
    expect(hook!.view).toBeNull();
    let second: Promise<void> | null = null;
    await act(async () => {
      second = hook!.start(args);
    });
    expect(hook!.view?.running).toBe(true);

    // The first run's keyed operation ends now.
    await act(async () => {
      keyed.releases[0]!();
      await first;
    });
    expect(hook!.view?.running).toBe(true);

    // The second run's own end does mark it done.
    await act(async () => {
      keyed.releases[1]!();
      await second;
    });
    expect(hook!.view?.running).toBe(false);
    await root.unmount();
  });
});
