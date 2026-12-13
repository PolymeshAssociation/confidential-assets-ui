import { fakeUnlockSource } from '@/test/fakeWorker';
import { describe, expect, it } from 'vitest';
import { createActivityCache } from '../activityCache';

const OWNER = 'genesis:0xaa';
const ACCOUNT = '0xaa';

describe('activity cache', () => {
  it('keeps an entry only while its account is unlocked', () => {
    const worker = fakeUnlockSource(ACCOUNT);
    const cache = createActivityCache<string>(worker);
    expect(cache.set(OWNER, ACCOUNT, 'k', 'rows')).toBe(true);
    expect(cache.get(OWNER, ACCOUNT, 'k')).toBe('rows');
  });

  it('drops everything on a lock, with no component mounted', () => {
    const worker = fakeUnlockSource(ACCOUNT);
    const cache = createActivityCache<string>(worker);
    cache.set(OWNER, ACCOUNT, 'k', 'rows');
    // The drawer is closed: only the module-level listener sees the lock.
    worker.set(null);
    expect(cache.size).toBe(0);
    // Unlocked again later: the decrypted rows are not back.
    worker.set(ACCOUNT);
    expect(cache.get(OWNER, ACCOUNT, 'k')).toBeUndefined();
  });

  it('drops everything when another key is unlocked', () => {
    const worker = fakeUnlockSource(ACCOUNT);
    const cache = createActivityCache<string>(worker);
    cache.set(OWNER, ACCOUNT, 'k', 'rows');
    worker.set('0xbb');
    expect(cache.size).toBe(0);
  });

  it('refuses a result that arrives after the lock', () => {
    const worker = fakeUnlockSource(ACCOUNT);
    const cache = createActivityCache<string>(worker);
    worker.set(null);
    expect(cache.set(OWNER, ACCOUNT, 'k', 'late rows')).toBe(false);
    expect(cache.size).toBe(0);
  });

  it('gives nothing while locked, even if no notification was seen', () => {
    let account: string | null = ACCOUNT;
    const cache = createActivityCache<string>({
      subscribe: () => () => {},
      unlockedAccount: () => account,
    });
    cache.set(OWNER, ACCOUNT, 'k', 'rows');
    account = null;
    expect(cache.get(OWNER, ACCOUNT, 'k')).toBeUndefined();
  });

  it("drops another owner's entries", () => {
    const worker = fakeUnlockSource(ACCOUNT);
    const cache = createActivityCache<string>(worker);
    cache.set(OWNER, ACCOUNT, 'k', 'rows');
    cache.keepFor('other-genesis:0xaa');
    expect(cache.size).toBe(0);
    cache.set(OWNER, ACCOUNT, 'k', 'rows');
    expect(cache.get('other-genesis:0xaa', ACCOUNT, 'k')).toBeUndefined();
  });
});
