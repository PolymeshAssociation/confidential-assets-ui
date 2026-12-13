import type {
  DartApi,
  DecryptedLegValues,
} from '@/services/confidential/dartApi';
import { fakeUnlockSource } from '@/test/fakeWorker';
import { describe, expect, it, vi } from 'vitest';
import type { FinalizedLegsDeps } from '../finalizedLegsReader';
import {
  NO_INDEXED_LEGS,
  createFinalizedLegsReader,
} from '../finalizedLegsReader';

const ME = '0xaa';
const OTHER = '0xbb';
const LEG_HEX = '0x010203';

const values = (role: DecryptedLegValues['role']): DecryptedLegValues => ({
  role,
  sender: '0xs',
  receiver: '0xr',
  assetId: 7,
  amount: 5n,
});

const amountMismatch = Object.assign(new Error('over'), {
  name: 'DartWasmError',
  code: 'AmountMismatch',
});

/**
 * Deps whose worker reads leg 0 as an auditor and finds leg 1 over the limit, unless
 * unbounded. `during` runs inside the keyed operation (e.g. a lock pressed mid-read).
 */
function deps(opts: { during?: () => void; legs?: number } = {}) {
  const dart = {
    decryptLegAsParty: vi.fn(async () => null),
    decryptLegAsKeyHolder: vi.fn(
      async (args: { legBytes: Uint8Array; maxAmount: unknown }) => {
        // Bounded, only the first leg read is under the limit.
        if (
          args.maxAmount !== null &&
          dart.decryptLegAsKeyHolder.mock.calls.length > 1
        )
          throw amountMismatch;
        return values('Auditor');
      },
    ),
  } satisfies Pick<DartApi, 'decryptLegAsParty' | 'decryptLegAsKeyHolder'>;
  const d: FinalizedLegsDeps = {
    fetchLegs: vi.fn(async () =>
      Array.from({ length: opts.legs ?? 2 }, (_, legId) => ({
        legId,
        encryptedData: LEG_HEX,
      })),
    ),
    executeWithKey: async (operation) => {
      const out = await operation(dart);
      opts.during?.();
      return out;
    },
    getBounds: vi.fn(async () => ({ maxAmount: 100n, maxAssetId: 9 })),
    loadAssets: vi.fn(async () => {}),
  };
  return { d, dart };
}

/** A reader as the hook mounts it: subscribed, reset to the selected key. */
function mounted(worker: ReturnType<typeof fakeUnlockSource>) {
  const reader = createFinalizedLegsReader(worker);
  reader.subscribe(() => {});
  reader.reset(ME);
  return reader;
}

describe('finalized legs reader', () => {
  it('reads each leg: one with details, one over the limit', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    const { d } = deps();
    await reader.decrypt(ME, d);
    const { walk, state } = reader.getSnapshot();
    expect(state).toBe('ready');
    expect(walk?.[0]).toMatchObject({ legId: 0, details: { assetId: '7' } });
    expect(walk?.[1]).toEqual({
      legId: 1,
      overLimit: true,
      encryptedHex: LEG_HEX,
    });
    expect(d.loadAssets).toHaveBeenCalledWith(['7']);
  });

  it('clears the legs when the worker locks', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    await reader.decrypt(ME, deps().d);
    expect(reader.getSnapshot().walk).toHaveLength(2);
    worker.set(null);
    expect(reader.getSnapshot()).toMatchObject({ walk: null, state: 'idle' });
  });

  it('clears the legs when another key is selected, and drops a read still running', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    await reader.decrypt(ME, deps().d);
    reader.reset(OTHER);
    expect(reader.getSnapshot()).toMatchObject({ walk: null, state: 'idle' });

    // A read for the earlier key ends after the switch: nothing of it is shown.
    reader.reset(ME);
    const late = reader.decrypt(ME, deps().d);
    reader.reset(OTHER);
    await late;
    expect(reader.getSnapshot().walk).toBeNull();
  });

  it('shows nothing when the keys were locked before the read ended', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    // Locked before the operation's last step, so `held` is false.
    const { d, dart } = deps();
    const locking: FinalizedLegsDeps = {
      ...d,
      executeWithKey: async (operation) => {
        worker.set(null);
        return operation(dart);
      },
    };
    await reader.decrypt(ME, locking);
    expect(reader.getSnapshot().walk).toBeNull();
  });

  it('keeps the result of a one-operation unlock, which locks after its last step', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    await reader.decrypt(ME, deps({ during: () => worker.set(null) }).d);
    expect(reader.getSnapshot().walk).toHaveLength(2);
  });

  it('reads an over-the-limit leg again with no amount limit and the key bound', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    const { d, dart } = deps();
    await reader.decrypt(ME, d);
    await reader.readUnbounded(ME, d, 1, LEG_HEX);
    expect(dart.decryptLegAsKeyHolder).toHaveBeenLastCalledWith({
      legBytes: expect.any(Uint8Array),
      maxAmount: null,
      maxAssetId: 9,
    });
    expect(reader.getSnapshot().walk?.[1]).toMatchObject({
      legId: 1,
      details: { assetId: '7' },
    });
  });

  it('shows a one-operation read without a limit, with the other legs', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    // The legs were read with a one-operation unlock: the keys are locked now.
    await reader.decrypt(ME, deps({ during: () => worker.set(null) }).d);
    expect(reader.getSnapshot().walk).toHaveLength(2);

    // The read unlocks, reads, and its own lock comes before it returns.
    const { d } = deps({
      during: () => {
        worker.set(null);
      },
    });
    const oneOp: FinalizedLegsDeps = {
      ...d,
      executeWithKey: async (operation) => {
        worker.set(ME);
        return d.executeWithKey(operation);
      },
    };
    await reader.decrypt(ME, oneOp);
    await reader.readUnbounded(ME, oneOp, 1, LEG_HEX);
    const { walk, state } = reader.getSnapshot();
    expect(state).toBe('ready');
    expect(walk?.[0]).toMatchObject({ legId: 0, details: { assetId: '7' } });
    expect(walk?.[1]).toMatchObject({ legId: 1, details: { assetId: '7' } });

    // A later lock or key switch still clears them.
    worker.set(ME);
    worker.set(null);
    expect(reader.getSnapshot().walk).toBeNull();
  });

  it('shows nothing when the keys are locked while the asset details load', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    // Kept unlocked: the operation returns with the keys held, then Lock is pressed.
    const { d } = deps();
    await reader.decrypt(ME, {
      ...d,
      loadAssets: async () => worker.set(null),
    });
    expect(reader.getSnapshot()).toMatchObject({ walk: null, state: 'idle' });
  });

  it('shows nothing of a no-limit read when the keys are locked while the asset details load', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    const { d } = deps();
    await reader.decrypt(ME, d);
    await reader.readUnbounded(
      ME,
      { ...d, loadAssets: async () => worker.set(null) },
      1,
      LEG_HEX,
    );
    expect(reader.getSnapshot()).toMatchObject({ walk: null, state: 'idle' });
  });

  it('says so when the indexer has no legs', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    const { d } = deps({ legs: 0 });
    await reader.decrypt(ME, d);
    expect(reader.getSnapshot()).toMatchObject({
      walk: null,
      state: 'error',
      error: NO_INDEXED_LEGS,
    });
  });
});
