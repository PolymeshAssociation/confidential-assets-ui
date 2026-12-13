import { UI_STYLE, type UiStyle } from '@/config/uiStyle';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatBlock, formatCount, plural, pluralWord } from '../formatText';

// The expectations are written for en-US grouping, whatever `UI_STYLE.countLocale` holds
// (each setting's own effect is tested in uiStyle.test.ts).
const saved = UI_STYLE.countLocale;
beforeEach(() => {
  (UI_STYLE as UiStyle).countLocale = 'en-US';
});
afterEach(() => {
  (UI_STYLE as UiStyle).countLocale = saved;
});

describe('formatCount and formatBlock', () => {
  it('group with en-US separators', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(999)).toBe('999');
    expect(formatCount(1234567)).toBe('1,234,567');
    expect(formatCount(12345678901234567890n)).toBe(
      '12,345,678,901,234,567,890',
    );
    expect(formatBlock(1234)).toBe('1,234');
  });
});

describe('pluralWord', () => {
  it('is singular for exactly 1', () => {
    expect(pluralWord(1, 'leg')).toBe('leg');
    expect(pluralWord(0, 'leg')).toBe('legs');
    expect(pluralWord(2, 'leg')).toBe('legs');
    expect(pluralWord(2, 'proof is', 'proofs are')).toBe('proofs are');
  });
});

describe('plural', () => {
  it('writes the count and its word', () => {
    expect(plural(1, 'second')).toBe('1 second');
    expect(plural(0, 'second')).toBe('0 seconds');
    expect(plural(1000, 'block')).toBe('1,000 blocks');
    expect(plural(3, 'entry', 'entries')).toBe('3 entries');
  });
});
