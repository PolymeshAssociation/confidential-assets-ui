import { fakeUnlockSource } from '@/test/fakeWorker';
import { describe, expect, it } from 'vitest';
import { OPEN_KEY, createOversightMemory } from '../oversightMemory';

const OWNER = 'genesis:0xaa';
const ACCOUNT = '0xaa';
const RESULT = { legs: [{ amount: 5n }] };

describe('oversight memory', () => {
  it('drops the decrypted legs on a lock, with no component mounted', () => {
    const worker = fakeUnlockSource(ACCOUNT);
    const memory = createOversightMemory<typeof RESULT>(worker);
    expect(memory.set(OWNER, ACCOUNT, OPEN_KEY, RESULT)).toBe(true);
    worker.set(null);
    expect(memory.size).toBe(0);
    worker.set(ACCOUNT);
    expect(memory.get(OWNER, ACCOUNT, OPEN_KEY)).toBeUndefined();
  });

  it('refuses a result that arrives after a lock', () => {
    const worker = fakeUnlockSource(ACCOUNT);
    const memory = createOversightMemory<typeof RESULT>(worker);
    worker.set(null);
    expect(memory.set(OWNER, ACCOUNT, OPEN_KEY, RESULT)).toBe(false);
    expect(memory.size).toBe(0);
  });

  it('clears when another key is unlocked', () => {
    const worker = fakeUnlockSource(ACCOUNT);
    const memory = createOversightMemory<typeof RESULT>(worker);
    memory.set(OWNER, ACCOUNT, OPEN_KEY, RESULT);
    worker.set('0xbb');
    expect(memory.size).toBe(0);
    expect(memory.get(OWNER, ACCOUNT, OPEN_KEY)).toBeUndefined();
  });
});
