import { describe, expect, it } from 'vitest';
import { shortenHex } from '../shortenHex';

describe('shortenHex', () => {
  it('keeps 4 characters after 0x and the last 4', () => {
    expect(shortenHex('0x' + 'ab'.repeat(32))).toBe('0xabab…abab');
    expect(shortenHex('0x1234567890abcdef')).toBe('0x1234…cdef');
  });

  it('shortens a value without 0x to 4 + 4', () => {
    expect(shortenHex('5GrwvaEF5zXb26Fz9rcQpDWS')).toBe('5Grw…pDWS');
  });

  it('returns a short value whole', () => {
    expect(shortenHex('0x1234abcd')).toBe('0x1234abcd');
    expect(shortenHex('')).toBe('');
  });
});

describe('shortenHex options', () => {
  it('keeps the given head and tail', () => {
    expect(
      shortenHex('0x' + '1234567890abcdef'.repeat(4), { head: 6, tail: 6 }),
    ).toBe('0x123456…abcdef');
    expect(shortenHex('5GrwvaEF5zXb26Fz9rcQpDWS', { head: 6, tail: 2 })).toBe(
      '5Grwva…WS',
    );
  });

  it('uses the default for a missing option', () => {
    expect(shortenHex('0x1234567890abcdef', { tail: 6 })).toBe('0x1234…abcdef');
    expect(shortenHex('0x1234567890abcdef', {})).toBe('0x1234…cdef');
  });

  it('returns a value whole when shortening would not shorten it', () => {
    expect(shortenHex('0x12345678901', { head: 4, tail: 6 })).toBe(
      '0x12345678901',
    );
  });
});
