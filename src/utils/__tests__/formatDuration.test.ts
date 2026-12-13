import { describe, expect, it } from 'vitest';
import { approxDuration, exactDuration } from '../formatDuration';

const DAY = 86_400_000;

describe('approxDuration', () => {
  it('rounds to a whole unit', () => {
    expect(approxDuration(18_000)).toBe('18 seconds');
    expect(approxDuration(600_000)).toBe('10 minutes');
    expect(approxDuration(3 * 3_600_000)).toBe('3 hours');
    expect(approxDuration(3 * 86_400_000)).toBe('3 days');
  });

  it('never goes below zero', () => {
    expect(approxDuration(-5_000)).toBe('0 seconds');
  });
});

describe('exactDuration', () => {
  it('24 hours, 1 minute, 90 minutes', () => {
    expect(exactDuration(DAY)).toBe('24 hours');
    expect(exactDuration(60_000)).toBe('1 minute');
    expect(exactDuration(90 * 60_000)).toBe('90 minutes');
    expect(exactDuration(3_600_000)).toBe('1 hour');
    expect(exactDuration(1500)).toBe('2 seconds');
  });
});
