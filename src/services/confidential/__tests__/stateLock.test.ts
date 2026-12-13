import { describe, expect, it, vi } from 'vitest';
import {
  StateInUseError,
  heldStateLocks,
  isStateLocked,
  subscribeStateLocks,
  withStateLock,
  withStateLocks,
} from '../stateLock';

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('withStateLock', () => {
  it('refuses a second action on the same account state while the first runs', async () => {
    const first = deferred<string>();
    const second = vi.fn(async () => 'second');

    const a = withStateLock('0xAA', '7', () => first.promise);
    // Taken synchronously: a second call in the same tick is already refused.
    await expect(withStateLock('0xaa', 7, second)).rejects.toBeInstanceOf(
      StateInUseError,
    );
    expect(second).not.toHaveBeenCalled();
    expect(isStateLocked('0xaa', '7')).toBe(true);

    first.resolve('first');
    await expect(a).resolves.toBe('first');
    expect(isStateLocked('0xaa', '7')).toBe(false);

    // Released: the next action runs.
    await expect(withStateLock('0xaa', '7', second)).resolves.toBe('second');
  });

  it('runs actions on another asset or another account in parallel', async () => {
    const first = deferred<void>();
    const a = withStateLock('0xaa', '7', () => first.promise);
    await expect(withStateLock('0xaa', '8', async () => 1)).resolves.toBe(1);
    await expect(withStateLock('0xbb', '7', async () => 2)).resolves.toBe(2);
    first.resolve();
    await a;
  });

  it('releases the lock when the action throws', async () => {
    const boom = new Error('refused');
    await expect(
      withStateLock('0xaa', '9', async () => {
        throw boom;
      }),
    ).rejects.toBe(boom);
    expect(isStateLocked('0xaa', '9')).toBe(false);
  });

  it('releases the lock when the action throws synchronously', async () => {
    const boom = new Error('sync');
    await expect(
      withStateLock('0xaa', '10', () => {
        throw boom;
      }),
    ).rejects.toBe(boom);
    expect(isStateLocked('0xaa', '10')).toBe(false);
  });

  it('notifies subscribers with a new snapshot on take and release', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeStateLocks(listener);
    const before = heldStateLocks();
    const done = deferred<void>();
    const a = withStateLock('0xcc', '1', () => done.promise);
    const during = heldStateLocks();
    expect(during).not.toBe(before);
    expect(during.size).toBe(before.size + 1);
    done.resolve();
    await a;
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    await withStateLock('0xcc', '1', async () => {});
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('services that spend a state take its lock', () => {
  const record = {
    version: 1 as const,
    accountPublicKey: '0xdd',
    assetId: '3',
    stateBytes: '',
    leafIndex: '0',
    updatedAt: 1,
  };
  // Any use of the API or the keys means the service went past the lock.
  const untouchable = new Proxy(
    {},
    {
      get() {
        throw new Error('touched');
      },
    },
  );

  it('refuses a leg proof and a mint while another action holds the state', async () => {
    const { runLegStateProof } = await import(
      '../settlement/settlementHelpers'
    );
    const { mintConfidentialAsset } = await import('../mintAsset');
    const held = deferred<void>();
    const holder = withStateLock('0xdd', '3', () => held.promise);

    await expect(
      runLegStateProof('senderAffirmation', {
        settlementId: '0x' + '11'.repeat(32),
        legId: 0,
        assetId: '3',
        record,
        polkadotApi: untouchable as never,
        dart: untouchable as never,
        submitTransaction: vi.fn(),
      }),
    ).rejects.toBeInstanceOf(StateInUseError);
    await expect(
      mintConfidentialAsset({
        did: '0x' + '22'.repeat(32),
        amount: 1n,
        record,
        polkadotApi: untouchable as never,
        dart: untouchable as never,
        submitTransaction: vi.fn(),
      }),
    ).rejects.toBeInstanceOf(StateInUseError);

    held.resolve();
    await holder;
  });
});

describe('withStateLocks', () => {
  it('takes every lock or none', async () => {
    const held = deferred<void>();
    const holder = withStateLock('0xbb', '2', () => held.promise);
    const action = vi.fn(async () => 'ran');
    await expect(
      withStateLocks(
        [
          { accountPublicKey: '0xaa', assetId: '1' },
          { accountPublicKey: '0xBB', assetId: 2 },
          { accountPublicKey: '0xcc', assetId: '3' },
        ],
        action,
      ),
    ).rejects.toBeInstanceOf(StateInUseError);
    expect(action).not.toHaveBeenCalled();
    expect(isStateLocked('0xaa', '1')).toBe(false);
    expect(isStateLocked('0xcc', '3')).toBe(false);
    held.resolve();
    await holder;

    const run = deferred<string>();
    const all = withStateLocks(
      [
        { accountPublicKey: '0xaa', assetId: '1' },
        { accountPublicKey: '0xbb', assetId: '2' },
      ],
      () => run.promise,
    );
    expect(isStateLocked('0xaa', '1')).toBe(true);
    expect(isStateLocked('0xbb', '2')).toBe(true);
    await expect(withStateLock('0xbb', '2', action)).rejects.toBeInstanceOf(
      StateInUseError,
    );
    run.resolve('done');
    await expect(all).resolves.toBe('done');
    expect(heldStateLocks().size).toBe(0);
  });

  it('releases every lock when the action throws', async () => {
    await expect(
      withStateLocks(
        [
          { accountPublicKey: '0xaa', assetId: '1' },
          { accountPublicKey: '0xbb', assetId: '1' },
        ],
        async () => {
          throw new Error('boom');
        },
      ),
    ).rejects.toThrow('boom');
    expect(isStateLocked('0xaa', '1')).toBe(false);
    expect(isStateLocked('0xbb', '1')).toBe(false);
  });
});
