import { describe, expect, it } from 'vitest';
import { DemoBusyError, withFlagLock } from '../runLock';

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    size: () => m.size,
  };
}

describe('withFlagLock', () => {
  it('runs, and frees the flag afterwards', async () => {
    const s = memoryStorage();
    expect(await withFlagLock(s, async () => 7)).toBe(7);
    expect(s.size()).toBe(0);
  });

  it('refuses while another run holds a fresh flag', async () => {
    const s = memoryStorage();
    await withFlagLock(s, async () => {
      await expect(withFlagLock(s, async () => 1)).rejects.toBeInstanceOf(
        DemoBusyError,
      );
    });
  });

  it('takes over a flag whose heartbeat stopped', async () => {
    const s = memoryStorage();
    s.setItem('polymesh_demo_run_lock', `other@${Date.now() - 60_000}`);
    expect(await withFlagLock(s, async () => 'ok')).toBe('ok');
  });

  it('frees the flag when the run throws', async () => {
    const s = memoryStorage();
    await expect(
      withFlagLock(s, async () => {
        throw new Error('x');
      }),
    ).rejects.toThrow('x');
    expect(s.size()).toBe(0);
  });
});
