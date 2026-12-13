import { describe, expect, it } from 'vitest';
import { toggleItem } from '../listItems';
import { compareBigInt, directed, flipDirection, nextSort } from '../sort';

describe('sort helpers', () => {
  it('directed negates for a descending sort', () => {
    expect(directed(3, 'asc')).toBe(3);
    expect(directed(3, 'desc')).toBe(-3);
  });

  it('compareBigInt compares beyond the float range', () => {
    const big = 2n ** 64n - 1n;
    expect(compareBigInt(big - 1n, big)).toBe(-1);
    expect(compareBigInt(big, big)).toBe(0);
    expect(compareBigInt(big, 0n)).toBe(1);
  });

  it('nextSort flips the same field and sorts another ascending', () => {
    expect(flipDirection('asc')).toBe('desc');
    expect(nextSort({ field: 'date', direction: 'desc' }, 'date')).toEqual({
      field: 'date',
      direction: 'asc',
    });
    expect(nextSort({ field: 'date', direction: 'desc' }, 'legs')).toEqual({
      field: 'legs',
      direction: 'asc',
    });
  });

  it('toggleItem adds or removes one value', () => {
    expect(toggleItem(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleItem(['a', 'b'], 'a')).toEqual(['b']);
  });
});
