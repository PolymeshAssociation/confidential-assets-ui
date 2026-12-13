import { describe, expect, it } from 'vitest';
import {
  MAX_BALANCE,
  formatAmount,
  parseAmount,
  toBigInt,
} from '../tokenAmount';

describe('formatAmount', () => {
  it('formats the largest u64 exactly', () => {
    expect(formatAmount(2n ** 64n - 1n, 6)).toBe('18446744073709.551615');
  });
  it('formats zero with zero decimals', () => {
    expect(formatAmount(0n, 0)).toBe('0');
  });
  it('pads small values', () => {
    expect(formatAmount(5n, 6)).toBe('0.000005');
  });
  it('trims trailing zeros', () => {
    expect(formatAmount(5500000n, 6)).toBe('5.5');
    expect(formatAmount(5000000n, 6)).toBe('5');
    expect(formatAmount(0n, 6)).toBe('0');
  });
  it('takes a decimal string or a number as well as a bigint', () => {
    expect(formatAmount('18446744073709551615', 6)).toBe(
      '18446744073709.551615',
    );
    expect(formatAmount('5', 6)).toBe('0.000005');
    expect(formatAmount('18446744073709551615', 18)).toBe(
      '18.446744073709551615',
    );
    expect(formatAmount(1500, 3)).toBe('1.5');
  });
  it('has no thousands separators when asked', () => {
    expect(formatAmount('1234567000000', 6, { grouping: false })).toBe(
      '1234567',
    );
  });
  it('groups the integer part when asked', () => {
    expect(formatAmount('1234567000000', 6, { grouping: true })).toBe(
      '1,234,567',
    );
    expect(formatAmount('1234567890', 3, { grouping: true })).toBe(
      '1,234,567.89',
    );
    expect(formatAmount(-1000n, 0, { grouping: true })).toBe('-1,000');
    expect(formatAmount(999n, 0, { grouping: true })).toBe('999');
  });
  it('throws an Error for a non-integer raw amount', () => {
    expect(() => formatAmount('1.5', 0)).toThrow(/Invalid raw amount/);
  });
  it('throws an Error for invalid decimals', () => {
    expect(() => formatAmount(1n, -1)).toThrow(/Invalid decimals/);
    expect(() => formatAmount(1n, 1.5)).toThrow(/Invalid decimals/);
  });
});

describe('toBigInt', () => {
  it('reads integers and refuses anything else', () => {
    expect(toBigInt('42')).toBe(42n);
    expect(toBigInt(7)).toBe(7n);
    expect(() => toBigInt('x')).toThrow(/Invalid raw amount: x/);
  });
});

describe('MAX_BALANCE', () => {
  it('is 2^48 - 1', () => {
    expect(MAX_BALANCE).toBe(2n ** 48n - 1n);
  });
});

describe('parseAmount', () => {
  it('parses decimals exactly', () => {
    expect(parseAmount('1.5', 6)).toBe(1500000n);
    expect(parseAmount('18446744073709.551615', 6)).toBe(2n ** 64n - 1n);
    expect(parseAmount('7', 0)).toBe(7n);
    expect(parseAmount('0.1', 18)).toBe(100000000000000000n);
  });
  it('accepts trailing and leading decimal points', () => {
    expect(parseAmount('1.', 6)).toBe(1000000n);
    expect(parseAmount('.5', 6)).toBe(500000n);
    expect(parseAmount('1.', 0)).toBe(1n);
  });
  it('allows zero', () => {
    expect(parseAmount('0', 6)).toBe(0n);
  });
  it('rejects more decimals than allowed', () => {
    expect(() => parseAmount('1.1234567', 6)).toThrow(Error);
    expect(() => parseAmount('1.5', 0)).toThrow(Error);
  });
  it('rejects negatives, empty and non-numeric input', () => {
    expect(() => parseAmount('-1', 6)).toThrow(Error);
    expect(() => parseAmount('', 6)).toThrow(Error);
    expect(() => parseAmount('  ', 6)).toThrow(Error);
    expect(() => parseAmount('abc', 6)).toThrow(Error);
    expect(() => parseAmount('1e3', 6)).toThrow(Error);
    expect(() => parseAmount('.', 6)).toThrow(Error);
  });
});
