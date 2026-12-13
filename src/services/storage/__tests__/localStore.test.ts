import { stubLocalStorage } from '@/test/memoryStorage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { draftKey, settlementKey, settlementsPrefix } from '../keys';
import {
  accountScopedStore,
  isQuotaError,
  listByPrefix,
  readJson,
  readText,
  removeByPrefix,
  writeJson,
  writeText,
} from '../localStore';

const G = '0x' + 'ab'.repeat(32);
const A = '0x' + '11'.repeat(32);
const B = '0x' + '22'.repeat(32);

/** Parses `{ n: number }`; `null` for anything else. */
function parseN(json: string): { n: number } | null {
  try {
    const v = JSON.parse(json) as { n?: unknown } | null;
    return v && typeof v.n === 'number' ? { n: v.n } : null;
  } catch {
    return null;
  }
}

let storage: Storage;

beforeEach(() => {
  storage = stubLocalStorage();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('readJson / readText', () => {
  it('parses a stored record; null when absent, empty or refused', () => {
    storage.setItem('k', '{"n":1}');
    storage.setItem('empty', '');
    storage.setItem('bad', '{not json');
    expect(readJson('k', parseN)).toEqual({ n: 1 });
    expect(readJson('missing', parseN)).toBeNull();
    expect(readJson('empty', parseN)).toBeNull();
    expect(readJson('bad', parseN)).toBeNull();
    expect(readText('k')).toBe('{"n":1}');
    expect(readText('missing')).toBeNull();
  });

  it('null when storage cannot be read', () => {
    vi.spyOn(storage, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(readJson('k', parseN)).toBeNull();
    expect(readText('k')).toBeNull();
  });
});

describe('writeJson / writeText', () => {
  const full = () => {
    const err = Object.assign(new Error('full'), {
      name: 'QuotaExceededError',
    });
    vi.spyOn(storage, 'setItem').mockImplementation(() => {
      throw err;
    });
    return err;
  };

  it('writes JSON.stringify of the value, and text as is', () => {
    writeJson('k', { n: 1, s: 'x' }, { onFull: 'throw', what: 'thing' });
    writeText('t', '42', { onFull: 'throw', what: 'thing' });
    expect(storage.getItem('k')).toBe('{"n":1,"s":"x"}');
    expect(storage.getItem('t')).toBe('42');
  });

  it("onFull 'throw': logs and throws the storage-full message", () => {
    const err = full();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() =>
      writeJson('k', { n: 1 }, { onFull: 'throw', what: 'settlement record' }),
    ).toThrow('Failed to save settlement record. Storage may be full.');
    expect(log).toHaveBeenCalledWith('Failed to save settlement record:', err);
  });

  it("onFull 'warn': warns and returns", () => {
    const err = full();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() =>
      writeText('k', '1', { onFull: 'warn', what: 'transfer scan' }),
    ).not.toThrow();
    expect(warn).toHaveBeenCalledWith('Could not save the transfer scan:', err);
  });

  it('a value JSON.stringify refuses is a failed write', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() =>
      writeJson('k', { n: 1n }, { onFull: 'throw', what: 'thing' }),
    ).toThrow('Failed to save thing. Storage may be full.');
    expect(storage.getItem('k')).toBeNull();
  });
});

describe('isQuotaError', () => {
  it('matches the names and codes browsers use, nothing else', () => {
    expect(isQuotaError({ name: 'QuotaExceededError' })).toBe(true);
    expect(isQuotaError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' })).toBe(true);
    expect(isQuotaError({ code: 22 })).toBe(true);
    expect(isQuotaError({ code: 1014 })).toBe(true);
    expect(isQuotaError(new Error('full'))).toBe(false);
    expect(isQuotaError(null)).toBe(false);
    expect(isQuotaError('QuotaExceededError')).toBe(false);
  });
});

describe('listByPrefix', () => {
  it('lists the parsed records under the prefix, skipping corrupt, empty and other entries', () => {
    storage.setItem('p_1', '{"n":1}');
    storage.setItem('p_2', '{not json');
    storage.setItem('p_3', '{"m":3}');
    storage.setItem('p_4', '');
    storage.setItem('q_5', '{"n":5}');
    storage.setItem('p_6', '{"n":6}');
    const keys: string[] = [];
    const listed = listByPrefix('p_', (json, key) => {
      keys.push(key);
      return parseN(json);
    });
    expect(listed).toEqual([
      { key: 'p_1', value: { n: 1 } },
      { key: 'p_6', value: { n: 6 } },
    ]);
    // Every non-empty entry under the prefix reaches the parser, with its key.
    expect(keys).toEqual(['p_1', 'p_2', 'p_3', 'p_6']);
  });

  it('throws a storage error to the caller', () => {
    vi.spyOn(storage, 'key').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    storage.setItem('p_1', '{"n":1}');
    expect(() => listByPrefix('p_', parseN)).toThrow('SecurityError');
  });
});

describe('removeByPrefix', () => {
  it('removes the keys under the prefix (and with the suffix), and counts them', () => {
    storage.setItem(`x_g1_${A}`, '1');
    storage.setItem(`x_g2_${A}`, '1');
    storage.setItem(`x_g1_${B}`, '1');
    storage.setItem(`y_g1_${A}`, '1');
    expect(removeByPrefix('x_', `_${A}`)).toBe(2);
    expect(storage.getItem(`x_g1_${B}`)).toBe('1');
    expect(storage.getItem(`y_g1_${A}`)).toBe('1');
    expect(removeByPrefix('x_')).toBe(1);
    expect(storage.length).toBe(1);
  });

  it("deleting an account's settlement records leaves its drafts alone", () => {
    const REF = '0x' + '77'.repeat(32);
    storage.setItem(settlementKey(G, A, REF), '{}');
    storage.setItem(settlementKey(G, B, REF), '{}');
    storage.setItem(draftKey(G, REF), '{}');
    expect(removeByPrefix(settlementsPrefix(G, A))).toBe(1);
    expect(storage.getItem(settlementKey(G, B, REF))).toBe('{}');
    expect(storage.getItem(draftKey(G, REF))).toBe('{}');
  });
});

describe('accountScopedStore', () => {
  const store = accountScopedStore({
    prefix: 'test_scoped_',
    parse: parseN,
    what: 'test record',
  });

  it('keys by network and account, and deletes an account on every network', () => {
    expect(store.key('0xg1', A)).toBe(`test_scoped_0xg1_${A}`);
    store.save('0xg1', A, { n: 1 });
    store.save('0xg2', A, { n: 2 });
    store.save('0xg1', B, { n: 3 });
    expect(storage.getItem(`test_scoped_0xg1_${A}`)).toBe('{"n":1}');
    expect(store.load('0xg2', A)).toEqual({ n: 2 });
    expect(store.load('0xg3', A)).toBeNull();
    expect(store.deleteForAccount(A)).toBe(2);
    expect(store.load('0xg1', A)).toBeNull();
    expect(store.load('0xg1', B)).toEqual({ n: 3 });
  });

  it('a failed save only warns', () => {
    vi.spyOn(storage, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => store.save('0xg1', A, { n: 1 })).not.toThrow();
    expect(warn).toHaveBeenCalledWith(
      'Could not save the test record:',
      expect.any(Error),
    );
  });
});
