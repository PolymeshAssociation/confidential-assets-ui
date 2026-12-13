import { describe, expect, it } from 'vitest';
import { fromListSignature, listSignature } from '../listSignature';

describe('listSignature', () => {
  it('is the same for the same values in any order or count', () => {
    expect(listSignature(['b', 'a', 'b'])).toBe('a,b');
    expect(listSignature(['a', 'b'])).toBe(listSignature(['b', 'a', 'a']));
  });

  it('sorts with the given order', () => {
    expect(listSignature(['10', '2', '2'])).toBe('10,2');
    expect(
      listSignature(['10', '2', '2'], (a, b) => Number(a) - Number(b)),
    ).toBe('2,10');
  });

  it('is empty for no values, and reads back to the values', () => {
    expect(listSignature([])).toBe('');
    expect(fromListSignature('')).toEqual([]);
    expect(fromListSignature(listSignature(['c', 'a']))).toEqual(['a', 'c']);
  });
});
