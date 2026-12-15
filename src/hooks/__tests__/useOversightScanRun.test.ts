/**
 * `useOversightScan` and the privacy rule for the console's decrypted legs: they show only while
 * the key that read them is unlocked. A Lock, a worker crash or another key unlocked clears them,
 * also when it comes during the scan; a one-operation unlock shows its own result. A scan that
 * another key's selection overtook shows nothing.
 */

import type { OversightScanResult } from '@/services/confidential/oversightScan';
import type { HostlessHook } from '@/test/hostlessRoot';
import { renderHostlessHook } from '@/test/hostlessRoot';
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
  /** The provider's keep-unlocked state (true once a prompt chose to keep the key unlocked). */
  keepUnlocked: true,
}));
const stable = vi.hoisted(() => ({
  polymesh: { polkadotApi: {}, genesisHash: '0xgen' },
  indexer: {
    client: {},
    status: { state: 'ready' },
    lastProcessedHeight: 10,
    refresh: async () => {},
  },
  bounds: { getBounds: async () => ({ maxAmount: 100n, maxAssetId: 9 }) },
}));
vi.mock('@/hooks/useConfidentialKey', () => ({
  useConfidentialKey: () => ({
    selectedKey: key.selected,
    executeWithKey: key.executeWithKey,
    keepUnlocked: key.keepUnlocked,
  }),
}));
vi.mock('@/hooks/usePolymesh', () => ({ usePolymesh: () => stable.polymesh }));
vi.mock('@/hooks/useIndexer', () => ({ useIndexer: () => stable.indexer }));
vi.mock('@/hooks/useKeyHolderBounds', () => ({
  useKeyHolderBounds: () => stable.bounds,
}));

const storedFor = (account: string) => ({
  version: 1,
  cursor: null,
  scannedAt: 0,
  legs: [{ settlementId: account, legId: 0, roles: ['auditor'] }],
});
vi.mock('@/services/storage/oversightStorage', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/storage/oversightStorage')
  >()),
  loadOversightScan: (_genesis: string, account: string) => storedFor(account),
}));

/** A decrypted leg, its amount named after the account that read it. */
const legOf = (account: string, amount = '25') => ({
  settlementId: account,
  legId: 0,
  amount,
});
/** Each scan or re-read waits for the test's `finish`. */
const pending = vi.hoisted(
  () => [] as { account: string; finish: () => void }[],
);
vi.mock('@/services/confidential/oversightScan', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/confidential/oversightScan')
  >()),
  runOversightScan: (p: { accountPublicKey: string }) =>
    new Promise<OversightScanResult>((resolve) =>
      pending.push({
        account: p.accountPublicKey,
        finish: () =>
          resolve({
            legs: [legOf(p.accountPublicKey)],
            stored: storedFor(p.accountPublicKey),
            maxAssetId: 9,
          } as unknown as OversightScanResult),
      }),
    ),
  rereadOversightLeg: (p: { leg: { settlementId: string } }) =>
    new Promise((resolve) =>
      pending.push({
        account: p.leg.settlementId,
        finish: () => resolve(legOf(p.leg.settlementId, '9000')),
      }),
    ),
}));

type Scan = ReturnType<typeof import('../useOversightScan').useOversightScan>;

describe('useOversightScan: the decrypted legs', () => {
  let w: Worker;
  let hook: HostlessHook<Scan> | null;
  let keep: boolean;

  const render = async () => {
    const { useOversightScan } = await import('../useOversightScan');
    hook = await renderHostlessHook(useOversightScan);
  };
  const current = () => hook!.current();
  /** Runs a scan to its end; `during` runs before the scan's last step returns. */
  const scan = async (during: () => void = () => {}) => {
    let done!: Promise<void>;
    await act(async () => {
      done = current().scan();
    });
    await act(async () => {
      during();
      pending.at(-1)!.finish();
      await done;
    });
  };
  /** The amounts shown (the fake legs carry one). */
  const amounts = () =>
    current().result?.legs.map(
      (l) => (l as unknown as { amount: string }).amount,
    ) ?? null;

  beforeEach(async () => {
    const { fakeExecuteWithKey } = await import('@/test/fakeWorker');
    w = await worker();
    // Also drops whatever the in-memory store kept from the test before.
    w.set(null);
    keep = true;
    key.selected = A;
    key.keepUnlocked = true;
    key.executeWithKey = fakeExecuteWithKey(w, {
      account: () => key.selected?.publicKey ?? null,
      keepUnlocked: () => keep,
    });
    pending.length = 0;
    hook = null;
  });
  afterEach(async () => {
    await hook?.unmount();
    vi.unstubAllGlobals();
  });

  it('shows them while the key is unlocked; a Lock clears them', async () => {
    await render();
    await scan();
    expect(amounts()).toEqual(['25']);
    await act(async () => w.set(null));
    expect(current().result).toBeNull();
    // What the device keeps (which legs matched) still shows as locked rows.
    expect(current().stored?.legs).toHaveLength(1);
  });

  it('another key unlocked clears them', async () => {
    await render();
    await scan();
    await act(async () => w.set(B.publicKey));
    expect(current().result).toBeNull();
  });

  it('a one-operation unlock shows its own result', async () => {
    keep = false;
    await render();
    await scan();
    expect(w.unlockedAccount()).toBeNull();
    expect(amounts()).toEqual(['25']);
  });

  it('a Lock pressed during the scan: its result is not shown', async () => {
    await render();
    await scan(() => w.set(null));
    expect(current().result).toBeNull();
    expect(current().running).toBe(false);
  });

  it('another key selected mid-scan: no render shows the earlier key’s legs', async () => {
    await render();
    let done!: Promise<void>;
    await act(async () => {
      done = current().scan();
    });
    key.selected = B;
    const from = hook!.renders.length;
    await hook!.rerender();
    await act(async () => {
      pending[0]!.finish();
      await done;
    });
    const after = hook!.renders.slice(from);
    expect(
      after.some((r) =>
        r.result?.legs.some((l) => l.settlementId === A.publicKey),
      ),
    ).toBe(false);
    expect(current().result).toBeNull();
    expect(current().stored?.legs[0]?.settlementId).toBe(B.publicKey);
  });

  it('a remount while still unlocked shows the kept result; after a Lock it does not', async () => {
    await render();
    await scan();
    await hook!.unmount();
    await render();
    expect(amounts()).toEqual(['25']);

    await hook!.unmount();
    await act(async () => w.set(null));
    await act(async () => w.set(A.publicKey));
    await render();
    expect(current().result).toBeNull();
  });

  it('a re-read without the limit: a Lock during it clears the legs', async () => {
    await render();
    await scan();
    const leg = current().result!.legs[0]!;
    let done!: Promise<void>;
    await act(async () => {
      done = current().readWithoutLimit(leg);
    });
    await act(async () => {
      w.set(null);
      pending.at(-1)!.finish();
      await done;
    });
    expect(current().result).toBeNull();
  });

  it('a re-read without the limit, still unlocked, replaces the leg', async () => {
    await render();
    await scan();
    const leg = current().result!.legs[0]!;
    let done!: Promise<void>;
    await act(async () => {
      done = current().readWithoutLimit(leg);
    });
    await act(async () => {
      pending.at(-1)!.finish();
      await done;
    });
    expect(amounts()).toEqual(['9000']);
  });
  it('starts by itself only for a key kept unlocked, not inside a one-operation unlock', async () => {
    key.keepUnlocked = false;
    await render();
    await act(async () => w.set(A.publicKey));
    expect(pending).toHaveLength(0);

    key.keepUnlocked = true;
    await hook!.rerender();
    expect(pending).toHaveLength(1);
  });
});
