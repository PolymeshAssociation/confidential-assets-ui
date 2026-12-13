import type { DartApi } from '@/services/confidential/dartApi';
import { PasswordEntryCancelledError } from '@/utils/error';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEYED_CALL_RETRY_MS } from '../keepUnlockedTimer';
import type { KeyActionsDeps } from '../keyActions';
import {
  createKeyActions,
  createUnlockPrompt,
  openKeyFile,
  unlockWithPassword,
} from '../keyActions';

const ACCOUNT = '0x' + 'aa'.repeat(32);
const WINDOW_MS = 600_000;

/**
 * A worker holding the keys of one account (or none). Each unlock gets a new session, as the
 * real client's never-reused counter does; a lock clears both.
 */
function fakeWorker() {
  let nextSession = 1;
  const w = {
    account: null as string | null,
    current: null as number | null,
    keyed: false,
    locks: 0,
    unlockedAccount: () => w.account,
    session: () => w.current,
    keyedCallInFlight: () => w.keyed,
    api: () => ({}) as DartApi,
    lock: vi.fn(async () => {
      w.locks += 1;
      w.account = null;
      w.current = null;
    }),
    unlockAs(account: string) {
      w.account = account;
      w.current = nextSession++;
    },
  };
  return w;
}

function setup() {
  const worker = fakeWorker();
  let keepUnlocked = false;
  const onWindowEnd = vi.fn(() => {
    keepUnlocked = false;
  });
  const deps: KeyActionsDeps = {
    worker,
    keepUnlockedMs: WINDOW_MS,
    keepUnlocked: () => keepUnlocked,
    onWindowEnd,
  };
  const actions = createKeyActions(deps);
  const prompt = createUnlockPrompt();
  /** The prompt's answer, as the password modal gives it after a successful unlock. */
  const answer = (keep: boolean, account = ACCOUNT) => {
    worker.unlockAs(account);
    if (keep) keepUnlocked = true;
    prompt.resolve({ keepUnlocked: keep });
  };
  return { worker, actions, prompt, answer, onWindowEnd };
}

/** An operation that stays pending until `finish()` (a wallet prompt left open, say). */
function pendingOperation() {
  let finish: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { operation: () => done, finish };
}

describe('createUnlockPrompt', () => {
  it('cancels a pending prompt when a new one opens, so its action does not wait for ever', async () => {
    const prompt = createUnlockPrompt();
    const first = prompt.request();
    const second = prompt.request();
    await expect(first).rejects.toBeInstanceOf(PasswordEntryCancelledError);
    expect(prompt.resolve({ keepUnlocked: true })).toBe(true);
    await expect(second).resolves.toEqual({ keepUnlocked: true });
    expect(prompt.isPending()).toBe(false);
    expect(prompt.resolve({ keepUnlocked: false })).toBe(false);
  });
});

describe('createKeyActions', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts the keep-unlocked window at the unlock, so an action stalled at the wallet prompt is locked', async () => {
    const { worker, actions, prompt, answer, onWindowEnd } = setup();
    const op = pendingOperation();
    const running = actions.run({
      account: ACCOUNT,
      unlock: () => prompt.request(),
      operation: op.operation,
    });
    answer(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(actions.running()).toBe(1);

    // The action never ends (signature prompt left open).
    await vi.advanceTimersByTimeAsync(WINDOW_MS);
    expect(worker.locks).toBe(1);
    expect(onWindowEnd).toHaveBeenCalledTimes(1);

    op.finish();
    await running;
    // The keys are already locked: no new window, no second lock.
    await vi.advanceTimersByTimeAsync(2 * WINDOW_MS);
    expect(worker.locks).toBe(1);
  });

  it('does not count an action waiting at the password prompt, so an abandoned prompt keeps nothing unlocked', async () => {
    const { worker, actions, prompt } = setup();
    // Action A opens a prompt nobody answers.
    void actions
      .run({
        account: ACCOUNT,
        unlock: () => new Promise(() => {}),
        operation: async () => 'a',
      })
      .catch(() => {});
    expect(actions.running()).toBe(0);

    // Action B, keys unlocked by another path without keep-unlocked, ends: it locks.
    worker.unlockAs(ACCOUNT);
    await expect(
      actions.run({
        account: ACCOUNT,
        unlock: () => prompt.request(),
        operation: async () => 'b',
      }),
    ).resolves.toBe('b');
    expect(worker.locks).toBe(1);
    expect(actions.running()).toBe(0);
  });

  it("ends a superseded prompt's action with PasswordEntryCancelledError, and the count returns to 0", async () => {
    const { actions, prompt, answer } = setup();
    const first = actions.run({
      account: ACCOUNT,
      unlock: () => prompt.request(),
      operation: async () => 'first',
    });
    const second = actions.run({
      account: ACCOUNT,
      unlock: () => prompt.request(),
      operation: async () => 'second',
    });
    await expect(first).rejects.toBeInstanceOf(PasswordEntryCancelledError);
    answer(false);
    await expect(second).resolves.toBe('second');
    expect(actions.running()).toBe(0);
  });

  it('restarts the window when an action starts, so a late action is not locked between its keyed calls', async () => {
    const { worker, actions, prompt, answer } = setup();
    const unlocking = actions.run({
      account: ACCOUNT,
      unlock: () => prompt.request(),
      operation: async () => undefined,
    });
    answer(true);
    await unlocking;

    // Nine minutes later, a new action starts and runs for two minutes between keyed calls.
    await vi.advanceTimersByTimeAsync(WINDOW_MS - 60_000);
    const op = pendingOperation();
    const late = actions.run({
      account: ACCOUNT,
      unlock: () => prompt.request(),
      operation: op.operation,
    });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(worker.locks).toBe(0);

    op.finish();
    await late;
    // The window starts again when it ends.
    await vi.advanceTimersByTimeAsync(WINDOW_MS - 1);
    expect(worker.locks).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(worker.locks).toBe(1);
  });

  it('waits for a keyed call in flight when the window runs out', async () => {
    const { worker, actions, prompt, answer } = setup();
    const unlocking = actions.run({
      account: ACCOUNT,
      unlock: () => prompt.request(),
      operation: async () => undefined,
    });
    answer(true);
    await unlocking;
    worker.keyed = true;
    await vi.advanceTimersByTimeAsync(WINDOW_MS + 3 * KEYED_CALL_RETRY_MS);
    expect(worker.locks).toBe(0);
    worker.keyed = false;
    await vi.advanceTimersByTimeAsync(KEYED_CALL_RETRY_MS);
    expect(worker.locks).toBe(1);
  });

  it('locks when the last action ends without keep-unlocked, not before', async () => {
    const { worker, actions, prompt, answer } = setup();
    const a = pendingOperation();
    const first = actions.run({
      account: ACCOUNT,
      unlock: () => prompt.request(),
      operation: a.operation,
    });
    answer(false);
    await vi.advanceTimersByTimeAsync(0);
    const second = actions.run({
      account: ACCOUNT,
      unlock: () => prompt.request(),
      operation: async () => undefined,
    });
    await second;
    expect(worker.locks).toBe(0);
    a.finish();
    await first;
    expect(worker.locks).toBe(1);
  });

  it.each([
    ['Lock', false],
    ['the window running out', true],
  ])(
    'an action that outlives a lock (%s) neither blocks the next session from locking nor acts when it ends',
    async (_how, firstKeep) => {
      const { worker, actions, prompt, answer } = setup();
      // Action 1 unlocks, then stalls at the wallet prompt.
      const stalled = pendingOperation();
      const first = actions.run({
        account: ACCOUNT,
        unlock: () => prompt.request(),
        operation: stalled.operation,
      });
      answer(firstKeep);
      await vi.advanceTimersByTimeAsync(0);
      expect(actions.running()).toBe(1);

      if (firstKeep) await vi.advanceTimersByTimeAsync(WINDOW_MS);
      else await worker.lock();
      expect(worker.locks).toBe(1);
      expect(actions.running()).toBe(0);

      // Action 2 unlocks without keep-unlocked and ends: it locks, despite action 1.
      const second = actions.run({
        account: ACCOUNT,
        unlock: () => prompt.request(),
        operation: async () => 'second',
      });
      await vi.advanceTimersByTimeAsync(0);
      answer(false);
      await expect(second).resolves.toBe('second');
      expect(worker.locks).toBe(2);
      expect(worker.session()).toBeNull();

      // Action 1 ends at last: no lock and no window of its own.
      stalled.finish();
      await first;
      await vi.advanceTimersByTimeAsync(3 * WINDOW_MS);
      expect(worker.locks).toBe(2);
      expect(actions.running()).toBe(0);
    },
  );

  it("an action of the key switched away from does not restart the new key's window when it ends", async () => {
    const OTHER = '0x' + 'bb'.repeat(32);
    const { worker, actions, prompt, answer } = setup();
    const stalled = pendingOperation();
    const first = actions.run({
      account: ACCOUNT,
      unlock: () => prompt.request(),
      operation: stalled.operation,
    });
    answer(true);
    await vi.advanceTimersByTimeAsync(0);

    // Key switch: the provider locks, then the other key is unlocked for a new action.
    await worker.lock();
    actions.clearWindow();
    const second = actions.run({
      account: OTHER,
      unlock: () => prompt.request(),
      operation: async () => 'other',
    });
    await vi.advanceTimersByTimeAsync(0);
    answer(true, OTHER);
    await second;
    expect(worker.unlockedAccount()).toBe(OTHER);
    expect(actions.running()).toBe(0);

    // Half a window later the first key's action ends: the window must not restart.
    await vi.advanceTimersByTimeAsync(WINDOW_MS / 2);
    stalled.finish();
    await first;
    expect(worker.locks).toBe(1);
    await vi.advanceTimersByTimeAsync(WINDOW_MS / 2);
    expect(worker.locks).toBe(2);
  });

  it("a stale action that ends while another prompt's unlock is in flight does not lock", async () => {
    const { worker, actions, prompt, answer } = setup();
    const stalled = pendingOperation();
    const first = actions.run({
      account: ACCOUNT,
      unlock: () => prompt.request(),
      operation: stalled.operation,
    });
    answer(false);
    await vi.advanceTimersByTimeAsync(0);
    await worker.lock();

    // Action 2's prompt is open (its unlock not done yet) when action 1 ends.
    const second = actions.run({
      account: ACCOUNT,
      unlock: () => prompt.request(),
      operation: async () => 'second',
    });
    await vi.advanceTimersByTimeAsync(0);
    stalled.finish();
    await first;
    expect(worker.lock).toHaveBeenCalledTimes(1);

    answer(true);
    await expect(second).resolves.toBe('second');
    expect(worker.locks).toBe(1);
    expect(worker.unlockedAccount()).toBe(ACCOUNT);
  });

  it('a run for another account asks for its password and does not arm the keep-unlocked window', async () => {
    const OTHER = '0x' + 'bb'.repeat(32);
    const { worker, actions, prompt, answer } = setup();
    // The selected key is kept unlocked.
    const selected = actions.run({
      account: ACCOUNT,
      unlock: () => prompt.request(),
      operation: async () => 'selected',
    });
    answer(true);
    await expect(selected).resolves.toBe('selected');
    expect(worker.unlockedAccount()).toBe(ACCOUNT);
    expect(worker.locks).toBe(0);

    const unlock = vi.fn(() => prompt.request());
    const other = actions.run({
      account: OTHER,
      unlock,
      operation: async () => worker.unlockedAccount(),
    });
    // The other key's prompt answers without "keep unlocked" (its modal has no such choice).
    // The selected key's window ends with its keys, without the caller clearing it.
    answer(false, OTHER);
    await expect(other).resolves.toBe(OTHER);
    expect(unlock).toHaveBeenCalledOnce();

    // After it ends the keys are locked, and no window locks anything later.
    expect(worker.unlockedAccount()).toBeNull();
    expect(worker.locks).toBe(1);
    await vi.advanceTimersByTimeAsync(WINDOW_MS * 2);
    expect(worker.locks).toBe(1);
  });

  it("a cancelled prompt for another key keeps the selected key's window running", async () => {
    const OTHER = '0x' + 'bb'.repeat(32);
    const { worker, actions, prompt, answer, onWindowEnd } = setup();
    const selected = actions.run({
      account: ACCOUNT,
      unlock: () => prompt.request(),
      operation: async () => 'selected',
    });
    answer(true);
    await selected;

    const other = actions.run({
      account: OTHER,
      unlock: () => prompt.request(),
      operation: async () => 'other',
    });
    await vi.advanceTimersByTimeAsync(1000);
    prompt.cancel();
    await expect(other).rejects.toBeInstanceOf(PasswordEntryCancelledError);
    // The selected key is still held, under its window.
    expect(worker.unlockedAccount()).toBe(ACCOUNT);
    expect(worker.locks).toBe(0);

    await vi.advanceTimersByTimeAsync(WINDOW_MS);
    expect(worker.locks).toBe(1);
    expect(worker.unlockedAccount()).toBeNull();
    expect(onWindowEnd).toHaveBeenCalledTimes(1);
  });

  it("an unanswered prompt for another key does not stop the selected key's window", async () => {
    const OTHER = '0x' + 'bb'.repeat(32);
    const { worker, actions, prompt, answer } = setup();
    const selected = actions.run({
      account: ACCOUNT,
      unlock: () => prompt.request(),
      operation: async () => 'selected',
    });
    answer(true);
    await selected;

    void actions
      .run({
        account: OTHER,
        unlock: () => prompt.request(),
        operation: async () => 'other',
      })
      .catch(() => undefined);
    // The prompt stays open: the selected key is locked when its window runs out.
    await vi.advanceTimersByTimeAsync(WINDOW_MS);
    expect(worker.locks).toBe(1);
    expect(worker.unlockedAccount()).toBeNull();
    prompt.cancel();
  });

  it('runs for several accounts one after another, each asking for its own password', async () => {
    const OTHER = '0x' + 'bb'.repeat(32);
    const { worker, actions, prompt, answer } = setup();
    const seen: (string | null)[] = [];
    for (const account of [ACCOUNT, OTHER]) {
      const run = actions.run({
        account,
        unlock: () => prompt.request(),
        operation: async () => {
          seen.push(worker.unlockedAccount());
        },
      });
      answer(false, account);
      await run;
      expect(worker.unlockedAccount()).toBeNull();
    }
    expect(seen).toEqual([ACCOUNT, OTHER]);
    expect(worker.locks).toBe(2);
  });
});

describe('unlockWithPassword', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const OTHER = '0x' + 'bb'.repeat(32);

  /** A worker whose `unlock` checks the password, as the real one does (InvalidPassword). */
  function withUnlock(worker: ReturnType<typeof fakeWorker>) {
    return Object.assign(worker, {
      unlock: vi.fn(
        async ({
          keyFile,
          password,
        }: {
          keyFile: string;
          password: string;
        }) => {
          if (password !== 'right') {
            throw Object.assign(new Error('Invalid password'), {
              code: 'InvalidPassword',
            });
          }
          worker.unlockAs(keyFile);
          return { accountPublicKey: keyFile, encryptionPublicKey: '0x' };
        },
      ),
    });
  }

  it('opens the key with the given password and shows no prompt', async () => {
    const { worker, actions, prompt } = setup();
    const w = withUnlock(worker);
    const request = vi.spyOn(prompt, 'request');
    const result = await actions.run({
      account: ACCOUNT,
      unlock: unlockWithPassword({
        worker: w,
        prompt,
        keyFile: ACCOUNT,
        publicKey: ACCOUNT,
        password: 'right',
      }),
      operation: async () => 'done',
    });
    expect(result).toBe('done');
    expect(request).not.toHaveBeenCalled();
    expect(w.unlock).toHaveBeenCalledWith({
      keyFile: ACCOUNT,
      password: 'right',
    });
    // One operation only: locked when it ends.
    expect(worker.account).toBeNull();
  });

  it('rejects a wrong password, as the prompt does, and runs nothing', async () => {
    const { worker, actions, prompt } = setup();
    const w = withUnlock(worker);
    const operation = vi.fn(async () => 'done');
    await expect(
      actions.run({
        account: ACCOUNT,
        unlock: unlockWithPassword({
          worker: w,
          prompt,
          keyFile: ACCOUNT,
          publicKey: ACCOUNT,
          password: 'wrong',
        }),
        operation,
      }),
    ).rejects.toMatchObject({ code: 'InvalidPassword' });
    expect(operation).not.toHaveBeenCalled();
  });

  it('replaces the keys held before', async () => {
    const { worker, actions, prompt } = setup();
    const w = withUnlock(worker);
    worker.unlockAs(OTHER);
    await actions.run({
      account: ACCOUNT,
      unlock: unlockWithPassword({
        worker: w,
        prompt,
        keyFile: ACCOUNT,
        publicKey: ACCOUNT,
        password: 'right',
      }),
      operation: async () => {
        expect(worker.account).toBe(ACCOUNT);
      },
    });
    expect(worker.account).not.toBe(OTHER);
  });

  it('cancels a prompt still pending, so only one unlock is in progress', async () => {
    const { worker, prompt } = setup();
    const w = withUnlock(worker);
    const pending = prompt.request();
    await unlockWithPassword({
      worker: w,
      prompt,
      keyFile: ACCOUNT,
      publicKey: ACCOUNT,
      password: 'right',
    })();
    await expect(pending).rejects.toBeInstanceOf(PasswordEntryCancelledError);
  });

  it('locks again and rejects a key file of another account', async () => {
    const { worker } = setup();
    const w = withUnlock(worker);
    await expect(
      unlockWithPassword({
        worker: w,
        keyFile: OTHER,
        publicKey: ACCOUNT,
        password: 'right',
      })(),
    ).rejects.toThrow('does not belong');
    expect(worker.account).toBeNull();
  });

  it('unlockAndKeep starts the keep-unlocked window, which locks on time', async () => {
    const { worker, actions } = setup();
    const w = withUnlock(worker);
    await actions.unlockAndKeep(
      unlockWithPassword({
        worker: w,
        keyFile: ACCOUNT,
        publicKey: ACCOUNT,
        password: 'right',
        keepUnlocked: true,
      }),
    );
    expect(worker.account).toBe(ACCOUNT);
    await vi.advanceTimersByTimeAsync(WINDOW_MS - 1);
    expect(worker.account).toBe(ACCOUNT);
    await vi.advanceTimersByTimeAsync(2);
    expect(worker.account).toBeNull();
  });
});

describe('openKeyFile: the keep choice before the unlock', () => {
  /** A choice holder, as the provider's ref. */
  function choice(initial = false) {
    let keep = initial;
    return {
      get: () => keep,
      set: vi.fn((value: boolean) => {
        keep = value;
      }),
    };
  }

  /**
   * A worker whose `unlock` notifies `onUnlocked` before it resolves, as the real client
   * tells its listeners (a page may start an action from there).
   */
  function notifyingWorker(
    worker: ReturnType<typeof fakeWorker>,
    onUnlocked: () => void,
  ) {
    return Object.assign(worker, {
      unlock: vi.fn(async ({ keyFile }: { keyFile: string }) => {
        worker.unlockAs(keyFile);
        onUnlocked();
        return { accountPublicKey: keyFile, encryptionPublicKey: '0x' };
      }),
    });
  }

  it('records "keep unlocked" before the worker unlocks', async () => {
    const worker = fakeWorker();
    const keepChoice = choice();
    const seen: boolean[] = [];
    const w = notifyingWorker(worker, () => seen.push(keepChoice.get()));
    await openKeyFile({
      worker: w,
      keyFile: ACCOUNT,
      publicKey: ACCOUNT,
      password: 'right',
      keep: true,
      keepChoice,
    });
    expect(seen).toEqual([true]);
    expect(keepChoice.get()).toBe(true);
  });

  it('leaves the choice alone without keep', async () => {
    const worker = fakeWorker();
    const keepChoice = choice();
    const w = notifyingWorker(worker, () => {});
    await openKeyFile({
      worker: w,
      keyFile: ACCOUNT,
      publicKey: ACCOUNT,
      password: 'right',
      keepChoice,
    });
    expect(keepChoice.set).not.toHaveBeenCalled();
  });

  it('puts the choice back when the unlock fails', async () => {
    const worker = fakeWorker();
    const keepChoice = choice(false);
    const w = Object.assign(worker, {
      unlock: vi.fn(async () => {
        throw Object.assign(new Error('Invalid password'), {
          code: 'InvalidPassword',
        });
      }),
    });
    await expect(
      openKeyFile({
        worker: w,
        keyFile: ACCOUNT,
        publicKey: ACCOUNT,
        password: 'wrong',
        keep: true,
        keepChoice,
      }),
    ).rejects.toMatchObject({ code: 'InvalidPassword' });
    expect(keepChoice.get()).toBe(false);
  });

  it('puts the choice back for a key file of another account', async () => {
    const worker = fakeWorker();
    const keepChoice = choice(false);
    const w = notifyingWorker(worker, () => {});
    await expect(
      openKeyFile({
        worker: w,
        keyFile: '0x' + 'bb'.repeat(32),
        publicKey: ACCOUNT,
        password: 'right',
        keep: true,
        keepChoice,
      }),
    ).rejects.toThrow('does not belong');
    expect(keepChoice.get()).toBe(false);
    expect(worker.account).toBeNull();
  });

  it('an action the unlock starts (the transfer scan) keeps the keys unlocked when it ends', async () => {
    vi.useFakeTimers();
    try {
      const worker = fakeWorker();
      const keepChoice = choice();
      const actions = createKeyActions({
        worker,
        keepUnlockedMs: WINDOW_MS,
        keepUnlocked: keepChoice.get,
        onWindowEnd: () => keepChoice.set(false),
      });
      const prompt = createUnlockPrompt();
      const scan = pendingOperation();
      let scanRun: Promise<unknown> | null = null;
      // The unlock's notification starts the scan, which finds the keys unlocked.
      const w = notifyingWorker(worker, () => {
        scanRun ??= actions.run({
          account: ACCOUNT,
          unlock: () => prompt.request(),
          operation: scan.operation,
        });
      });
      // The action that asked for the password ("Decrypt from the indexer").
      const decrypt = actions.run({
        account: ACCOUNT,
        unlock: () => prompt.request(),
        operation: async () => 'legs',
      });
      // The password modal's submit, with "Keep unlocked" ticked.
      await openKeyFile({
        worker: w,
        keyFile: ACCOUNT,
        publicKey: ACCOUNT,
        password: 'right',
        keep: true,
        keepChoice,
      });
      prompt.resolve({ keepUnlocked: true });
      await expect(decrypt).resolves.toBe('legs');
      scan.finish();
      await scanRun;
      expect(worker.locks).toBe(0);
      expect(worker.account).toBe(ACCOUNT);
      // The window still locks on time.
      await vi.advanceTimersByTimeAsync(WINDOW_MS + 1);
      expect(worker.account).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
