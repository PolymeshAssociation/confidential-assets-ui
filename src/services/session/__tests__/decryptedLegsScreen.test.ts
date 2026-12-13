import { fakeUnlockSource } from '@/test/fakeWorker';
import { describe, expect, it } from 'vitest';
import { createDecryptedLegsScreen } from '../decryptedLegsScreen';

const ME = '0xaa';
const OTHER = '0xbb';

/** A screen for `ME`, subscribed as the dialog is, with `ME` unlocked (keep unlocked). */
function setup() {
  const source = fakeUnlockSource(ME);
  const screen = createDecryptedLegsScreen<string>(source);
  screen.subscribe(() => {});
  screen.reset(ME);
  return { source, screen, legs: () => [...screen.getSnapshot().legs] };
}

/** A read of every leg that decrypts `ids` with the keys held, and ends. */
function readAll(screen: ReturnType<typeof setup>['screen'], ids: number[]) {
  const token = screen.begin('all');
  for (const id of ids) {
    screen.step(token, id);
    screen.show(token, id, `leg ${id}`);
  }
  screen.ended(token);
  screen.end(token);
}

describe('decryptedLegsScreen', () => {
  it('shows the legs of a read with the keys held', () => {
    const { screen, legs } = setup();
    readAll(screen, [0, 1]);
    expect(legs()).toEqual([
      [0, 'leg 0'],
      [1, 'leg 1'],
    ]);
    expect(screen.getSnapshot().lockedOut).toBe(false);
  });

  it('a lock after the legs are shown clears them and offers a new read', () => {
    const { source, screen, legs } = setup();
    readAll(screen, [0, 1]);
    source.set(null);
    expect(legs()).toEqual([]);
    expect(screen.getSnapshot().lockedOut).toBe(true);
    // A new read brings them back and ends the offer.
    source.set(ME);
    readAll(screen, [0]);
    expect(legs()).toEqual([[0, 'leg 0']]);
    expect(screen.getSnapshot().lockedOut).toBe(false);
  });

  it('another key unlocked clears them too', () => {
    const { source, screen, legs } = setup();
    readAll(screen, [0]);
    source.set(OTHER);
    expect(legs()).toEqual([]);
  });

  it('clearing the selected key (or selecting another) clears them', () => {
    const { screen, legs } = setup();
    readAll(screen, [0]);
    screen.reset(null);
    expect(legs()).toEqual([]);
    readAll(screen, [0]);
    // Without a key nothing is ever shown.
    expect(legs()).toEqual([]);
  });

  it('a one-operation unlock still shows its own read: its lock comes after the last step', () => {
    const { source, screen, legs } = setup();
    const token = screen.begin('all');
    screen.step(token, 0);
    screen.step(token, 1);
    screen.show(token, 0, 'leg 0');
    // The operation's own lock comes before it returns; leg 1's asset details finish loading
    // after that.
    source.set(null);
    expect(legs()).toEqual([]);
    screen.ended(token);
    screen.show(token, 1, 'leg 1');
    screen.end(token);
    expect(legs()).toEqual([
      [0, 'leg 0'],
      [1, 'leg 1'],
    ]);
    expect(screen.getSnapshot().lockedOut).toBe(false);
    // A later lock clears them.
    source.set(ME);
    source.set(null);
    expect(legs()).toEqual([]);
  });

  it('a lock before the last step (which stops the read) shows nothing', () => {
    const { source, screen, legs } = setup();
    const token = screen.begin('all');
    screen.step(token, 0);
    screen.show(token, 0, 'leg 0');
    source.set(null);
    // The next leg fails as locked: its step runs with no keys held.
    screen.step(token, 1);
    screen.ended(token);
    screen.end(token);
    expect(legs()).toEqual([]);
    expect(screen.getSnapshot().lockedOut).toBe(true);
  });

  it("a read of one leg keeps the legs shown when it started, through its unlock's own lock", () => {
    const { source, screen, legs } = setup();
    readAll(screen, [0]);
    const token = screen.begin('one');
    // The real order: the last step (held), the operation's own lock, then it returns.
    screen.step(token, 1);
    source.set(null);
    screen.ended(token);
    screen.show(token, 1, 'leg 1');
    screen.end(token);
    expect(legs()).toEqual([
      [0, 'leg 0'],
      [1, 'leg 1'],
    ]);
  });

  it('a one-leg read that fails (or is not involved) keeps the other legs through its own lock', () => {
    const { source, screen, legs } = setup();
    readAll(screen, [0, 1]);
    const token = screen.begin('one');
    // It fails (or is not involved) with the keys held at its last step, then its own lock.
    screen.step(token, 2);
    source.set(null);
    screen.ended(token);
    screen.end(token);
    expect(legs()).toEqual([
      [0, 'leg 0'],
      [1, 'leg 1'],
    ]);
    expect(screen.getSnapshot().lockedOut).toBe(false);
  });

  it('a one-leg read stopped by a lock shows nothing and offers a new read', () => {
    const { source, screen, legs } = setup();
    readAll(screen, [0]);
    const token = screen.begin('one');
    source.set(null);
    // Its last step runs with no keys held.
    screen.step(token, 1);
    screen.ended(token);
    screen.end(token);
    expect(legs()).toEqual([]);
    expect(screen.getSnapshot().lockedOut).toBe(true);
  });

  it("a lock after the keyed operation returned (asset details loading) is not the read's own: nothing shows", () => {
    const { source, screen, legs } = setup();
    // Keep unlocked: every step held, the operation returns, no lock of its own.
    const token = screen.begin('all');
    screen.step(token, 0);
    screen.show(token, 0, 'leg 0');
    screen.step(token, 1);
    screen.ended(token);
    // The keys lock while leg 1's asset details load.
    source.set(null);
    screen.show(token, 1, 'leg 1');
    screen.end(token);
    expect(legs()).toEqual([]);
    expect(screen.getSnapshot().lockedOut).toBe(true);
  });

  it('the same for a one-leg read: the earlier legs do not come back either', () => {
    const { source, screen, legs } = setup();
    readAll(screen, [0]);
    const token = screen.begin('one');
    screen.step(token, 1);
    screen.ended(token);
    source.set(null);
    screen.show(token, 1, 'leg 1');
    screen.end(token);
    expect(legs()).toEqual([]);
    expect(screen.getSnapshot().lockedOut).toBe(true);
  });

  it('a lock that stops a read before any leg showed offers a new read', () => {
    const { source, screen, legs } = setup();
    const token = screen.begin('all');
    screen.step(token);
    source.set(null);
    screen.step(token, 0);
    screen.ended(token);
    screen.show(token, 0, 'leg 0');
    screen.end(token);
    expect(legs()).toEqual([]);
    expect(screen.getSnapshot().lockedOut).toBe(true);
  });

  it("an action's one-operation lock clears the legs (the user chose not to keep the keys)", () => {
    const { source, screen, legs } = setup();
    readAll(screen, [0]);
    // An action unlocks and locks again: no read of this screen is running.
    source.set(ME);
    source.set(null);
    expect(legs()).toEqual([]);
    expect(screen.getSnapshot().lockedOut).toBe(true);
  });

  // The orderings below are those where a foreign lock is not followed by a `Locked` error: the
  // read's state must come from the worker, not from how the read failed.

  it('a worker crash during the keyed call (a lock notification, then not Locked) shows nothing', () => {
    const { source, screen, legs } = setup();
    readAll(screen, [0, 1]);
    const token = screen.begin('one');
    // The crash forgets the session (notifies like a lock) before the call rejects with
    // WorkerCrashed; the operation's last step then observes no keys held.
    source.set(null);
    screen.step(token, 2);
    screen.ended(token);
    screen.end(token);
    expect(legs()).toEqual([]);
    expect(screen.getSnapshot().lockedOut).toBe(true);
  });

  it('a lock during a chain read of the operation (which then fails, not as Locked) shows nothing', () => {
    const { source, screen, legs } = setup();
    readAll(screen, [0, 1]);
    const token = screen.begin('one');
    // Locked while the encrypted leg or the bounds are read; that read rejects, and the
    // operation's last step observes no keys held.
    source.set(null);
    screen.step(token, 2);
    screen.ended(token);
    screen.end(token);
    expect(legs()).toEqual([]);
    expect(screen.getSnapshot().lockedOut).toBe(true);
  });

  it('a lock before the keyed call, a new unlock, then an ordinary failure: the earlier legs stay gone', () => {
    const { source, screen, legs } = setup();
    readAll(screen, [0, 1]);
    const token = screen.begin('one');
    // Locked in the wait before the keyed call: the legs go now.
    source.set(null);
    expect(legs()).toEqual([]);
    // The call prompts again and unlocks for one operation, which fails with the keys held at
    // its last step, then locks.
    source.set(ME);
    screen.step(token, 2);
    source.set(null);
    screen.ended(token);
    screen.end(token);
    expect(legs()).toEqual([]);
    expect(screen.getSnapshot().lockedOut).toBe(true);
  });

  it('the same with a successful read: only its own leg shows', () => {
    const { source, screen, legs } = setup();
    readAll(screen, [0, 1]);
    const token = screen.begin('one');
    source.set(null);
    source.set(ME);
    screen.step(token, 2);
    source.set(null);
    screen.ended(token);
    screen.show(token, 2, 'leg 2');
    screen.end(token);
    expect(legs()).toEqual([[2, 'leg 2']]);
    expect(screen.getSnapshot().lockedOut).toBe(false);
  });

  it('a one-leg read under a one-operation unlock, begun while locked, keeps the legs shown', () => {
    const { source, screen, legs } = setup();
    // An earlier read under a one-operation unlock: its own lock leaves its legs shown.
    const first = screen.begin('all');
    screen.step(first, 0);
    screen.step(first, 1);
    source.set(null);
    screen.ended(first);
    screen.show(first, 0, 'leg 0');
    screen.show(first, 1, 'leg 1');
    screen.end(first);
    // A retry of leg 2 prompts (its unlock is not a lock's aftermath) and fails, then locks.
    const token = screen.begin('one');
    source.set(ME);
    screen.step(token, 2);
    source.set(null);
    screen.ended(token);
    screen.end(token);
    expect(legs()).toEqual([
      [0, 'leg 0'],
      [1, 'leg 1'],
    ]);
    expect(screen.getSnapshot().lockedOut).toBe(false);
  });

  it('a read overtaken by another key or transfer shows nothing', () => {
    const { screen, legs } = setup();
    const token = screen.begin('all');
    screen.step(token, 0);
    screen.reset(ME);
    screen.show(token, 0, 'leg 0');
    screen.end(token);
    expect(legs()).toEqual([]);
  });
});
