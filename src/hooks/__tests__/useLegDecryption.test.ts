/**
 * `useLegDecryption` (Observer, key mode) over a fake worker: legs decrypted before a Lock
 * pressed during the read are never shown, a lock while asset details load shows nothing, a
 * one-operation unlock shows its own read, and no render shows one key's (or one transfer's)
 * values for another.
 */

import type { LegReading } from '@/components/observer/observerView';
import { createHostlessRoot } from '@/test/hostlessRoot';
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY_A = { publicKey: '0x' + 'aa'.repeat(32), alias: 'A' };
const KEY_B = { publicKey: '0x' + 'bb'.repeat(32), alias: 'B' };

const key = vi.hoisted(() => ({
  selected: null as { publicKey: string; alias: string } | null,
}));
/** Hooks into the read: inside each leg's decryption, after the operation, in asset loads. */
const at = vi.hoisted(() => ({
  leg: (() => {}) as (legId: number) => void,
  afterOperation: () => {},
  assetDetails: () => {},
}));
/** Every render's readings, in order. */
const renders = vi.hoisted(
  () => [] as { readings: ReadonlyMap<number, LegReading>; busy: boolean }[],
);

vi.mock('@/services/confidential/dartWorkerClient', async () => {
  const { fakeUnlockSource } = await import('@/test/fakeWorker');
  return { dartWorker: fakeUnlockSource() };
});
type Worker = {
  set(account: string | null): void;
  unlockedAccount(): string | null;
  subscribe(l: () => void): () => void;
};
const worker = async () =>
  (await import('@/services/confidential/dartWorkerClient'))
    .dartWorker as unknown as Worker;

vi.mock('@/hooks/useUnlockedAccount', async () => {
  const { useSyncExternalStore } = await import('react');
  const w = await worker();
  return {
    useUnlockedAccount: () =>
      useSyncExternalStore(w.subscribe, w.unlockedAccount),
  };
});
// The same values on every render, as the providers give.
const stable = vi.hoisted(() => ({
  polymesh: { polkadotApi: {}, genesisHash: '0xgen' },
  bounds: { getBounds: async () => ({ maxAmount: 100n, maxAssetId: 9 }) },
}));
vi.mock('@/hooks/usePolymesh', () => ({ usePolymesh: () => stable.polymesh }));
vi.mock('@/hooks/useKeyHolderBounds', () => ({
  useKeyHolderBounds: () => stable.bounds,
}));
const getAssetDetails = async () => {
  at.assetDetails();
  return { name: 'Bond', symbol: 'BND', decimals: 0 };
};
vi.mock('@/hooks/useAsset', () => ({ useAsset: () => ({ getAssetDetails }) }));

/** The selected key's keyed operation: kept unlocked unless `during` locks after it. */
const executeWithKey = async ({
  operation,
}: {
  operation: (dart: unknown) => Promise<unknown>;
}) => {
  const w = await worker();
  if (w.unlockedAccount() !== key.selected?.publicKey) {
    w.set(key.selected!.publicKey);
  }
  const dart = { scanLegs: async () => ({ results: [] }) };
  const out = await operation(dart);
  at.afterOperation();
  return out;
};
vi.mock('@/hooks/useConfidentialKey', () => ({
  useConfidentialKey: () => ({ selectedKey: key.selected, executeWithKey }),
}));
vi.mock('@/services/confidential/settlement', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/confidential/settlement')
  >()),
  // Each leg: decrypted while the selected key is unlocked, else Locked.
  decryptEncryptedLegLazily: async (legId: number) => {
    at.leg(legId);
    const w = await worker();
    if (w.unlockedAccount() !== key.selected?.publicKey) {
      throw new Error('Locked');
    }
    return {
      leg: {
        roles: ['auditor'],
        assetId: '7',
        amount: String((key.selected === KEY_A ? 100 : 200) + legId),
        senderEncryptionKey: '0xs',
        receiverEncryptionKey: '0xr',
      },
    };
  },
}));

const leg = (legId: number) => ({
  legId,
  encryptedHex: '0x0102',
  byteLength: 2,
  mediatorCount: 0,
  sender: null,
  receiver: null,
  mediators: [],
});
const transfer = (settlementId: string, legs: number) => ({
  settlementId,
  status: 'Pending',
  memo: null,
  legCount: legs,
  source: 'indexer' as const,
  indexerBlock: 1,
  legs: Array.from({ length: legs }, (_, i) => leg(i)),
});
/** One array for every render, as the page's list gives. */
const NO_ROWS: never[] = [];
const X = transfer('1', 2);
const Y = transfer('2', 2);

const decrypted = (r: { readings: ReadonlyMap<number, LegReading> }) =>
  [...r.readings.values()].filter((v) => v.kind === 'decrypted');
const amounts = (r: { readings: ReadonlyMap<number, LegReading> }) =>
  decrypted(r).map((d) =>
    d.kind === 'decrypted' ? d.amount.split(' ')[0] : '',
  );
const last = () => renders[renders.length - 1]!;

describe('useLegDecryption', () => {
  let root: Awaited<ReturnType<typeof createHostlessRoot>>;
  let Probe: (props: { settlement: typeof X }) => null;

  const render = (settlement: typeof X) =>
    root.render(h(Probe, { settlement }));
  /** Lets the read's promises settle. */
  const settle = () => act(async () => {});

  beforeEach(async () => {
    renders.length = 0;
    at.leg = () => {};
    at.afterOperation = () => {};
    at.assetDetails = () => {};
    key.selected = KEY_A;
    (await worker()).set(KEY_A.publicKey);
    const { useLegDecryption } = await import('../useLegDecryption');
    Probe = ({ settlement }) => {
      const r = useLegDecryption({ mode: 'key', settlement, rows: NO_ROWS });
      renders.push(r);
      return null;
    };
    root = await createHostlessRoot();
  });
  afterEach(async () => {
    await root.unmount();
    vi.unstubAllGlobals();
  });

  it('shows the legs read with the keys held, and a Lock clears them', async () => {
    await render(X);
    await settle();
    expect(decrypted(last())).toHaveLength(2);
    await act(async () => (await worker()).set(null));
    expect(decrypted(last())).toHaveLength(0);
  });

  it('a Lock pressed during the first read shows none of the legs read before it', async () => {
    const w = await worker();
    // Leg 0 decrypts; Lock is pressed before leg 1.
    at.leg = (legId) => {
      if (legId === 1) w.set(null);
    };
    await render(X);
    await settle();
    expect(renders.some((r) => decrypted(r).length > 0)).toBe(false);
  });

  it('a Lock while the asset details load shows nothing', async () => {
    const w = await worker();
    at.assetDetails = () => w.set(null);
    await render(X);
    await settle();
    expect(renders.some((r) => decrypted(r).length > 0)).toBe(false);
  });

  it('a one-operation unlock shows its own read', async () => {
    const w = await worker();
    w.set(null);
    at.afterOperation = () => w.set(null);
    await render(X);
    await settle();
    expect(decrypted(last())).toHaveLength(2);
  });

  it('another key: no render shows the earlier key’s amounts', async () => {
    await render(X);
    await settle();
    expect(amounts(last())).toEqual(['100', '101']);
    renders.length = 0;
    key.selected = KEY_B;
    await render(X);
    await settle();
    expect(amounts(renders[0]!)).toEqual([]);
    expect(renders.some((r) => amounts(r).includes('100'))).toBe(false);
    expect(amounts(last())).toEqual(['200', '201']);
  });

  it('another transfer: no render shows the earlier transfer’s amounts', async () => {
    await render(X);
    await settle();
    expect(decrypted(last())).toHaveLength(2);
    renders.length = 0;
    await render(Y);
    expect(decrypted(renders[0]!)).toHaveLength(0);
  });
});
