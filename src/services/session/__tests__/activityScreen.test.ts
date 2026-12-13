import { fakeUnlockSource } from '@/test/fakeWorker';
import { describe, expect, it } from 'vitest';
import { createActivityScreen } from '../activityScreen';

const ACCOUNT = '0xaa';
const OLD_ROWS = ['old row'];
const NEW_ROWS = ['new row'];

/** A screen on mount: React has subscribed, and the account's rows are shown. */
function mounted(
  worker: ReturnType<typeof fakeUnlockSource>,
  shown?: string[],
) {
  const screen = createActivityScreen<string[]>(worker);
  const unsubscribe = screen.subscribe(() => {});
  screen.reset(ACCOUNT, shown);
  return { screen, unsubscribe };
}

describe('activity screen', () => {
  it('clears the rows on a lock with no load running', () => {
    const worker = fakeUnlockSource(ACCOUNT);
    const { screen } = mounted(worker, OLD_ROWS);
    expect(screen.getSnapshot()).toMatchObject({
      walk: OLD_ROWS,
      state: 'ready',
    });
    worker.set(null);
    expect(screen.getSnapshot()).toMatchObject({ walk: null, state: 'idle' });
  });

  it('scenario A: Lock during Refresh, then the load fails: the error shows no rows', () => {
    const worker = fakeUnlockSource(ACCOUNT);
    const { screen } = mounted(worker, OLD_ROWS);
    const token = screen.begin()!;
    // Lock pressed while the indexer is being read: the rows go at once.
    worker.set(null);
    expect(screen.getSnapshot()).toMatchObject({
      walk: null,
      state: 'loading',
    });
    // The next keyed call rejects with Locked.
    screen.end(token, { kind: 'error', error: 'Locked' });
    expect(screen.getSnapshot()).toEqual({
      walk: null,
      state: 'error',
      error: 'Locked',
    });
  });

  it('a lock after the keyed operation returned hides the walk; its own lock before that does not', () => {
    const worker = fakeUnlockSource(ACCOUNT);
    const { screen } = mounted(worker);
    // Kept unlocked: held at the last step; Lock pressed after the operation returned.
    let token = screen.begin()!;
    let held = screen.held(ACCOUNT);
    screen.ended(token);
    worker.set(null);
    screen.end(token, { kind: 'walk', walk: NEW_ROWS, held });
    expect(screen.getSnapshot()).toMatchObject({ walk: null, state: 'idle' });

    // One-operation unlock: its own lock comes before the operation returns.
    worker.set(ACCOUNT);
    token = screen.begin()!;
    held = screen.held(ACCOUNT);
    worker.set(null);
    screen.ended(token);
    screen.end(token, { kind: 'walk', walk: NEW_ROWS, held });
    expect(screen.getSnapshot()).toMatchObject({
      walk: NEW_ROWS,
      state: 'ready',
    });
  });

  it('scenario B: Lock after the last keyed call, before the walk ends: nothing is shown', () => {
    const worker = fakeUnlockSource(ACCOUNT);
    const { screen } = mounted(worker, OLD_ROWS);
    const token = screen.begin()!;
    // The final (unkeyed) prefix lookup is still running when Lock is pressed.
    worker.set(null);
    // The operation's last step reads whether the account is still unlocked.
    const held = screen.held(ACCOUNT);
    expect(held).toBe(false);
    screen.end(token, { kind: 'walk', walk: NEW_ROWS, held });
    expect(screen.getSnapshot()).toMatchObject({ walk: null, state: 'idle' });
  });

  it('a one-operation unlock shows its own result after the key locks', () => {
    const worker = fakeUnlockSource(null);
    const { screen } = mounted(worker);
    const token = screen.begin()!;
    // The prompt unlocks the key for this operation only.
    worker.set(ACCOUNT);
    const held = screen.held(ACCOUNT);
    expect(held).toBe(true);
    // executeWithKey locks when the operation ends, before the hook sees its result.
    worker.set(null);
    screen.end(token, { kind: 'walk', walk: NEW_ROWS, held });
    expect(screen.getSnapshot()).toMatchObject({
      walk: NEW_ROWS,
      state: 'ready',
    });
    // Another key unlocked later: the rows go.
    worker.set('0xbb');
    expect(screen.getSnapshot()).toMatchObject({ walk: null, state: 'idle' });
  });

  it('a one-operation Refresh replaces the rows a one-operation load showed', () => {
    const worker = fakeUnlockSource(null);
    const { screen } = mounted(worker);
    let token = screen.begin()!;
    worker.set(ACCOUNT);
    let held = screen.held(ACCOUNT);
    worker.set(null);
    screen.end(token, { kind: 'walk', walk: OLD_ROWS, held });
    token = screen.begin()!;
    worker.set(ACCOUNT);
    held = screen.held(ACCOUNT);
    worker.set(null);
    expect(screen.getSnapshot()).toMatchObject({
      walk: null,
      state: 'loading',
    });
    screen.end(token, { kind: 'walk', walk: NEW_ROWS, held });
    expect(screen.getSnapshot()).toMatchObject({
      walk: NEW_ROWS,
      state: 'ready',
    });
  });

  it('keeps the rows under an error while the account stays unlocked', () => {
    const worker = fakeUnlockSource(ACCOUNT);
    const { screen } = mounted(worker, OLD_ROWS);
    const token = screen.begin()!;
    screen.end(token, { kind: 'error', error: 'indexer down' });
    expect(screen.getSnapshot()).toEqual({
      walk: OLD_ROWS,
      state: 'error',
      error: 'indexer down',
    });
  });

  it('ignores a load that a key change overtook, and a second load while one runs', () => {
    const worker = fakeUnlockSource(ACCOUNT);
    const { screen } = mounted(worker);
    const token = screen.begin()!;
    expect(screen.begin()).toBeNull();
    screen.reset('0xbb', undefined);
    screen.end(token, { kind: 'walk', walk: NEW_ROWS, held: true });
    expect(screen.getSnapshot()).toMatchObject({ walk: null, state: 'idle' });
  });

  it('a cancelled prompt goes back to what was shown', () => {
    const worker = fakeUnlockSource(ACCOUNT);
    const { screen } = mounted(worker, OLD_ROWS);
    const token = screen.begin()!;
    screen.end(token, { kind: 'cancelled' });
    expect(screen.getSnapshot()).toMatchObject({
      walk: OLD_ROWS,
      state: 'ready',
    });
  });

  it('stops following the worker once nothing is subscribed', () => {
    const worker = fakeUnlockSource(ACCOUNT);
    const { screen, unsubscribe } = mounted(worker, OLD_ROWS);
    unsubscribe();
    let calls = 0;
    const again = screen.subscribe(() => calls++);
    worker.set(null);
    expect(calls).toBe(1);
    again();
  });
});
