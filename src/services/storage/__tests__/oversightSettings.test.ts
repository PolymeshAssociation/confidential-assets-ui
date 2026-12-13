import { stubLocalStorage } from '@/test/memoryStorage';
import { MAX_BALANCE } from '@/utils/tokenAmount';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MAX_AMOUNT_SETTING,
  deleteMaxAmountSettingsOfAccount,
  loadMaxAmountSetting,
  maxAmountStorageKey,
  parseCustomAmount,
  parseMaxAmountSetting,
  saveMaxAmountSetting,
  subscribeMaxAmountSettings,
} from '../oversightSettings';

const G = '0x' + '11'.repeat(32);
const A = '0x' + 'aa'.repeat(32);

describe('oversightSettings', () => {
  beforeEach(() => {
    stubLocalStorage();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('defaults to the supply bound', () => {
    expect(loadMaxAmountSetting(G, A)).toEqual(DEFAULT_MAX_AMOUNT_SETTING);
    expect(DEFAULT_MAX_AMOUNT_SETTING).toEqual({ mode: 'supply' });
  });

  it('round-trips each mode, writing only mode and custom', () => {
    for (const setting of [
      { mode: 'supply' as const },
      { mode: 'none' as const },
      { mode: 'custom' as const, custom: '123456' },
    ]) {
      saveMaxAmountSetting(G, A, { ...setting, extra: 'x' } as never);
      expect(loadMaxAmountSetting(G, A)).toEqual(setting);
      const raw = JSON.parse(localStorage.getItem(maxAmountStorageKey(G, A))!);
      expect(Object.keys(raw).sort()).toEqual(Object.keys(setting).sort());
    }
  });

  it('drops malformed JSON and values with a warning', () => {
    expect(parseMaxAmountSetting('{')).toBeNull();
    expect(parseMaxAmountSetting('{"mode":"custom","custom":"-1"}')).toBeNull();
    expect(
      parseMaxAmountSetting('{"mode":"custom","custom":"1.5"}'),
    ).toBeNull();
    expect(parseMaxAmountSetting('{"mode":"all"}')).toBeNull();
    expect(console.warn).toHaveBeenCalledTimes(4);
    localStorage.setItem(maxAmountStorageKey(G, A), 'not json');
    expect(loadMaxAmountSetting(G, A)).toEqual(DEFAULT_MAX_AMOUNT_SETTING);
  });

  it('takes a custom amount up to the library maximum', () => {
    expect(parseCustomAmount(' 42 ')).toBe(42n);
    expect(parseCustomAmount(String(MAX_BALANCE))).toBe(MAX_BALANCE);
    expect(parseCustomAmount(String(MAX_BALANCE + 1n))).toBeNull();
    expect(parseCustomAmount('')).toBeNull();
  });

  it('tells subscribers, and is removed with the key on every network', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeMaxAmountSettings(listener);
    saveMaxAmountSetting(G, A, { mode: 'none' });
    saveMaxAmountSetting('0x22', A, { mode: 'none' });
    saveMaxAmountSetting(G, '0xbb', { mode: 'none' });
    expect(listener).toHaveBeenCalledTimes(3);
    deleteMaxAmountSettingsOfAccount(A);
    expect(localStorage.length).toBe(1);
    expect(listener).toHaveBeenCalledTimes(4);
    unsubscribe();
  });
});
