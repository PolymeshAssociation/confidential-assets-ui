import type { DecryptedLegValues } from '@/services/confidential/dartApi';
import { fakeUnlockSource } from '@/test/fakeWorker';
import { describe, expect, it, vi } from 'vitest';
import type { ObserverKeyDeps, ObserverKeyInput } from '../observerKeyReader';
import { createObserverKeyReader } from '../observerKeyReader';

const ME = '0xaa';
const HEX = '0x0102';

const INPUT: ObserverKeyInput = {
  pageLegs: [{ settlementId: '1', encryptedData: HEX }],
  settlementId: '1',
  legs: [
    { legId: 0, encryptedHex: HEX },
    { legId: 1, encryptedHex: HEX },
  ],
};

const values: DecryptedLegValues = {
  role: 'Auditor',
  sender: '0xs',
  receiver: '0xr',
  assetId: 7,
  amount: 5n,
};

/**
 * Deps whose worker reads every leg as an auditor while `ME` is unlocked (else `Locked`).
 * `beforeLeg` runs before each leg's decryption, `after` once the keyed operation returned
 * (a one-operation lock), `assets` while asset details load.
 */
function deps(
  worker: ReturnType<typeof fakeUnlockSource>,
  opts: {
    beforeLeg?: (legId: number) => void;
    after?: () => void;
    assets?: () => void;
  } = {},
): ObserverKeyDeps<{ symbol: string }> {
  let legId = 0;
  const dart = {
    scanLegs: vi.fn(async () => ({
      results: [{ ok: true as const, role: 'Receiver' as const }],
    })),
    decryptLegAsParty: vi.fn(async () => null),
    // Read as an auditor (no party role).
    decryptLegAsKeyHolder: vi.fn(async () => {
      opts.beforeLeg?.(legId++);
      if (worker.unlockedAccount() !== ME) throw new Error('Locked');
      return values;
    }),
  };
  return {
    executeWithKey: async (operation) => {
      const out = await operation(dart);
      opts.after?.();
      return out;
    },
    getBounds: async () => ({ maxAmount: 100n, maxAssetId: 9 }),
    getAssetDetails: async () => {
      opts.assets?.();
      return { symbol: 'ABC' };
    },
  };
}

function mounted(worker: ReturnType<typeof fakeUnlockSource>) {
  const reader = createObserverKeyReader<{ symbol: string }>(worker);
  reader.subscribe(() => {});
  reader.reset(ME);
  return reader;
}

describe('observer key reader', () => {
  it('shows the legs and roles read, and a lock clears them', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    await reader.read(ME, INPUT, deps(worker));
    const { walk, state } = reader.getSnapshot();
    expect(state).toBe('ready');
    expect(walk?.legs.size).toBe(2);
    expect(walk?.legs.get(0)).toMatchObject({ ok: true, amount: '5' });
    expect(walk?.assets.get('7')).toEqual({ symbol: 'ABC' });
    expect(walk?.scan).toHaveLength(1);
    worker.set(null);
    expect(reader.getSnapshot().walk).toBeNull();
  });

  it('a lock during the read shows none of the legs decrypted before it', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    const d = deps(worker, {
      beforeLeg: (legId) => {
        if (legId === 1) worker.set(null);
      },
    });
    await reader.read(ME, INPUT, d);
    expect(reader.getSnapshot()).toMatchObject({ walk: null, state: 'idle' });
  });

  it('a lock while asset details load shows nothing', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    await reader.read(
      ME,
      INPUT,
      deps(worker, { assets: () => worker.set(null) }),
    );
    expect(reader.getSnapshot()).toMatchObject({ walk: null, state: 'idle' });
  });

  it('a one-operation unlock shows its own read', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    await reader.read(
      ME,
      INPUT,
      deps(worker, { after: () => worker.set(null) }),
    );
    expect(reader.getSnapshot().walk?.legs.size).toBe(2);
  });

  it('the next read keeps the page roles while it runs, not the open transfer’s legs', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    await reader.read(ME, INPUT, deps(worker));
    let during: unknown;
    const next = reader.read(
      ME,
      { ...INPUT, settlementId: '2' },
      {
        ...deps(worker),
        executeWithKey: async () => {
          during = reader.getSnapshot();
          throw new Error('Indexer down');
        },
      },
    );
    await next;
    expect(during).toMatchObject({
      state: 'loading',
      walk: { settlementId: null, legs: new Map(), scan: [{ ok: true }] },
    });
    // A failure keeps the roles and says why.
    expect(reader.getSnapshot()).toMatchObject({
      state: 'error',
      error: 'Indexer down',
      walk: { legs: new Map() },
    });
  });

  it('another key (reset) shows nothing of the last one', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    await reader.read(ME, INPUT, deps(worker));
    reader.reset('0xbb');
    expect(reader.getSnapshot().walk).toBeNull();
  });
});
