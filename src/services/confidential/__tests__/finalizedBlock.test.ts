import type { ApiPromise } from '@polkadot/api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RESYNC_FINALITY_TIMEOUT_MS,
  afterBestBlockFinalized,
  waitForFinalizedBlock,
} from '../finalizedBlock';

/** A fake api whose finalized-head subscription the test drives with `emit`. */
function fakeApi() {
  let listener: ((header: { number: { toNumber(): number } }) => void) | null =
    null;
  const unsub = vi.fn();
  const api = {
    rpc: {
      chain: {
        getHeader: vi.fn(async () => ({ number: { toNumber: () => 10 } })),
        subscribeFinalizedHeads: async (
          cb: (header: { number: { toNumber(): number } }) => void,
        ) => {
          listener = cb;
          return unsub;
        },
      },
    },
  } as unknown as ApiPromise;
  const emit = (n: number) => listener?.({ number: { toNumber: () => n } });
  return { api, emit, unsub };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('waitForFinalizedBlock', () => {
  it('resolves once the finalized head reaches the block', async () => {
    const { api, emit, unsub } = fakeApi();
    const wait = waitForFinalizedBlock(api, 10, 5_000);
    await Promise.resolve();
    await Promise.resolve();
    emit(8);
    emit(11);
    await expect(wait).resolves.toBe(11);
    expect(unsub).toHaveBeenCalled();
  });

  it('rejects on timeout and unsubscribes', async () => {
    vi.useFakeTimers();
    const { api, emit, unsub } = fakeApi();
    const wait = waitForFinalizedBlock(api, 10, 1_000);
    const caught = wait.catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(0);
    emit(5);
    await vi.advanceTimersByTimeAsync(1_000);
    const err = await caught;
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/not finalized in time/);
    expect(unsub).toHaveBeenCalled();
  });
});

describe('afterBestBlockFinalized', () => {
  it('runs the check once the best block at the call is finalized', async () => {
    const { api, emit, unsub } = fakeApi();
    const check = vi.fn(async () => {});
    const done = afterBestBlockFinalized(api, check);
    await vi.waitFor(() => expect(api.rpc.chain.getHeader).toHaveBeenCalled());
    await Promise.resolve();
    emit(9);
    await Promise.resolve();
    expect(check).not.toHaveBeenCalled();
    emit(10);
    await done;
    expect(check).toHaveBeenCalledTimes(1);
    expect(unsub).toHaveBeenCalled();
  });

  it('runs the check anyway when the block is not finalized in time', async () => {
    vi.useFakeTimers();
    const { api, emit } = fakeApi();
    const check = vi.fn(async () => {});
    const done = afterBestBlockFinalized(api, check);
    await vi.advanceTimersByTimeAsync(0);
    emit(9);
    await vi.advanceTimersByTimeAsync(RESYNC_FINALITY_TIMEOUT_MS - 1);
    expect(check).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('runs the check anyway when the best block cannot be read', async () => {
    const { api } = fakeApi();
    vi.mocked(api.rpc.chain.getHeader).mockRejectedValueOnce(
      new Error('node gone'),
    );
    const check = vi.fn(async () => {});
    await afterBestBlockFinalized(api, check);
    expect(check).toHaveBeenCalledTimes(1);
  });
});
