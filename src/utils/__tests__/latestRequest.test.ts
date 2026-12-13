import { describe, expect, it } from 'vitest';
import { createLatestRequest } from '../latestRequest';

describe('createLatestRequest', () => {
  it('keeps only the latest request current', () => {
    const latest = createLatestRequest();
    const first = latest.begin();
    expect(latest.isCurrent(first)).toBe(true);
    const second = latest.begin();
    expect(latest.isCurrent(first)).toBe(false);
    expect(latest.isCurrent(second)).toBe(true);
  });

  it('makes every started request stale on invalidate', () => {
    const latest = createLatestRequest();
    const token = latest.begin();
    latest.invalidate();
    expect(latest.isCurrent(token)).toBe(false);
  });

  it('drops a late answer to an older request (out-of-order resolution)', async () => {
    const latest = createLatestRequest();
    const shown: string[] = [];
    const check = async (label: string, delay: number) => {
      const token = latest.begin();
      await new Promise((r) => setTimeout(r, delay));
      if (latest.isCurrent(token)) shown.push(label);
    };
    await Promise.all([check('old password', 30), check('new password', 5)]);
    expect(shown).toEqual(['new password']);
  });
});
