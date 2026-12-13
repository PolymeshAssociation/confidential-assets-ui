import type { AssetDetails } from '@/types/asset';
import { describe, expect, it } from 'vitest';
import {
  assetPickOption,
  checkLegAmount,
  MAX_LEG_AMOUNT,
  NOT_REGISTERED_HERE_MESSAGE,
  sanitizeAmountInput,
  spendableAssets,
  stateActionBlockReason,
} from '../settlementForm';

describe('checkLegAmount', () => {
  it('gives nothing for empty input', () => {
    expect(checkLegAmount('', 6)).toEqual({});
    expect(checkLegAmount('  ', 6)).toEqual({});
  });

  it('allows a zero amount', () => {
    expect(checkLegAmount('0', 6)).toEqual({ value: 0n });
    expect(checkLegAmount('0.000', 6, '0')).toEqual({ value: 0n });
  });

  it('reads a trailing dot as a whole number', () => {
    expect(checkLegAmount('1.', 6)).toEqual({ value: 1_000_000n });
  });

  it('is exact beyond float precision', () => {
    expect(checkLegAmount('18446744073709.551615', 6)).toEqual({
      value: MAX_LEG_AMOUNT,
    });
    expect(checkLegAmount('0.1', 18).value).toBe(10n ** 17n);
  });

  it('rejects too many decimals, junk and u64 overflow', () => {
    expect(checkLegAmount('1.1234567', 6).error).toMatch(/decimal places/);
    expect(checkLegAmount('abc', 6).error).toBeDefined();
    expect(checkLegAmount('18446744073709551616', 0).error).toMatch(
      /larger than the chain allows/,
    );
  });

  it('compares against the balance with bigints', () => {
    expect(checkLegAmount('5', 0, '5')).toEqual({ value: 5n });
    expect(checkLegAmount('5.000001', 6, 5_000_000n).error).toBe(
      'Insufficient balance. Available: 5',
    );
    // Above 2^53: a float comparison would call these equal.
    expect(
      checkLegAmount('9007199254740993', 0, '9007199254740992').error,
    ).toMatch(/Insufficient balance/);
  });
});

describe('sanitizeAmountInput', () => {
  it('keeps digits and the first dot', () => {
    expect(sanitizeAmountInput('1.')).toBe('1.');
    expect(sanitizeAmountInput('1.2.3')).toBe('1.23');
    expect(sanitizeAmountInput('-1,5e3')).toBe('153');
    expect(sanitizeAmountInput('.5')).toBe('.5');
  });
});

describe('asset state guard', () => {
  const asset = (assetId: string, stateStatus?: AssetDetails['stateStatus']) =>
    ({ assetId, stateStatus }) as AssetDetails;

  it('offers only assets with a spendable state', () => {
    expect(
      spendableAssets([
        asset('1', 'ok'),
        asset('2', 'pendingUnknown'),
        asset('3', 'unsupported'),
        asset('5', 'stale'),
        asset('4'),
      ]).map((a) => a.assetId),
    ).toEqual(['1']);
  });

  it('gives a reason for every non-ok state', () => {
    expect(stateActionBlockReason('ok')).toBeUndefined();
    expect(stateActionBlockReason(undefined)).toBe(NOT_REGISTERED_HERE_MESSAGE);
    for (const status of [
      'pendingUnknown',
      'stale',
      'unsupported',
      'unreadable',
      'missing',
    ] as const) {
      expect(stateActionBlockReason(status)).toBeTruthy();
    }
  });
});

describe('assetPickOption', () => {
  const asset = { assetId: '7', name: 'Euro', symbol: 'EUR' };
  it('a frozen asset stays listed, disabled and labelled (frozen)', () => {
    expect(assetPickOption(asset, null)).toEqual({
      value: '7',
      label: 'Euro (EUR)',
      disabled: false,
    });
    expect(assetPickOption(asset, undefined).disabled).toBe(false);
    expect(assetPickOption(asset, 'Issuer')).toEqual({
      value: '7',
      label: 'Euro (EUR) (frozen)',
      disabled: true,
    });
    expect(
      assetPickOption({ assetId: '8', name: '', symbol: '' }, 'Root'),
    ).toEqual({ value: '8', label: 'Asset 8 (frozen)', disabled: true });
  });
});
