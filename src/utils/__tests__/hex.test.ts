import { describe, expect, it } from 'vitest';
import {
  HEX32_ANY_CASE,
  HEX32_LOWER,
  hexByteLength,
  isHex32,
  isHex32Lower,
  normalizeHexKey,
  sameHex,
  with0x,
  without0x,
} from '../hex';

const LOWER = '0x' + 'ab'.repeat(32);
const UPPER = '0x' + 'AB'.repeat(32);

describe('32-byte hex patterns', () => {
  it('lower-only accepts lowercase and refuses upper case', () => {
    expect(isHex32Lower(LOWER)).toBe(true);
    expect(isHex32Lower(UPPER)).toBe(false);
    expect(HEX32_LOWER.test(LOWER)).toBe(true);
  });

  it('either case accepts both', () => {
    expect(isHex32(LOWER)).toBe(true);
    expect(isHex32(UPPER)).toBe(true);
    expect(HEX32_ANY_CASE.test(UPPER)).toBe(true);
  });

  it('both need 0x and exactly 64 digits', () => {
    expect(isHex32('ab'.repeat(32))).toBe(false);
    expect(isHex32(LOWER + 'a')).toBe(false);
    expect(isHex32('0x' + 'zz'.repeat(32))).toBe(false);
    expect(isHex32Lower(LOWER.slice(0, -1))).toBe(false);
  });
});

describe('normalizeHexKey', () => {
  it('adds 0x and lowercases', () => {
    expect(normalizeHexKey('AB')).toBe('0xab');
    expect(normalizeHexKey(' 0XAB ')).toBe('0xab');
  });
});

describe('with0x / without0x', () => {
  it('adds the prefix only when missing, keeping case', () => {
    expect(with0x('AB')).toBe('0xAB');
    expect(with0x('0xAB')).toBe('0xAB');
  });

  it('removes the prefix only when present, keeping case', () => {
    expect(without0x('0xAB')).toBe('AB');
    expect(without0x('AB')).toBe('AB');
  });
});

describe('sameHex', () => {
  it('ignores case, 0x and surrounding spaces', () => {
    expect(sameHex(LOWER, UPPER.slice(2))).toBe(true);
    expect(sameHex(' 0xAB', '0xab ')).toBe(true);
    expect(sameHex('0xab', '0xac')).toBe(false);
  });
});

describe('hexByteLength', () => {
  it('counts the bytes of a hex string', () => {
    expect(hexByteLength('0x0102ff')).toBe(3);
    expect(hexByteLength('0102')).toBe(2);
  });
});
