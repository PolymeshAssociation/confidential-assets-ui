import type {
  LegStatus,
  SettlementRole,
  SettlementStatus,
} from '@/types/settlement';
import { formatDate, formatDateTime, formatTime } from '@/utils/formatDate';
import { formatBlock, formatCount, plural } from '@/utils/formatText';
import { formatAmount } from '@/utils/tokenAmount';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LEG_STATUS_COLOR,
  ROLE_COLOR,
  SETTLEMENT_STATUS_COLOR,
  UI_STYLE,
  settlementStatusColor,
  type UiStyle,
} from '../uiStyle';

type Style = UiStyle;
const style = UI_STYLE as Style;
const saved: Style = { ...UI_STYLE };

/** Sets one style value for this test; `afterEach` puts the saved values back. */
function set<K extends keyof Style>(key: K, value: Style[K]) {
  style[key] = value;
}

afterEach(() => {
  Object.assign(style, saved);
});

const AT = Date.UTC(2026, 11, 10, 14, 5, 9);

describe('UI_STYLE.amountGrouping', () => {
  it('true: token amounts get thousands separators', () => {
    set('amountGrouping', true);
    expect(formatAmount('1234567890', 3)).toBe('1,234,567.89');
  });
  it('false: token amounts have none', () => {
    set('amountGrouping', false);
    expect(formatAmount('1234567890', 3)).toBe('1234567.89');
  });
  it('an explicit option wins over the setting', () => {
    set('amountGrouping', false);
    expect(formatAmount('1234000', 0, { grouping: true })).toBe('1,234,000');
  });
});

describe('UI_STYLE.countLocale', () => {
  it('counts, block numbers and plurals follow it', () => {
    set('countLocale', 'de-DE');
    expect(formatCount(1234567)).toBe('1.234.567');
    expect(formatBlock(1234)).toBe('1.234');
    expect(plural(1000, 'block')).toBe('1.000 blocks');
    set('countLocale', 'en-US');
    expect(formatCount(1234567)).toBe('1,234,567');
    expect(plural(1000, 'block')).toBe('1,000 blocks');
  });
});

describe('UI_STYLE dates', () => {
  const DATE = { year: 'numeric', month: 'short', day: 'numeric' } as const;
  const TIME = { hour: '2-digit', minute: '2-digit' } as const;

  it('is "Dec 11, 2026, 08:14 PM" by default: en-US, month as a word', () => {
    expect(style.dateLocale).toBe('en-US');
    expect(formatDate(AT)).toBe(new Date(AT).toLocaleDateString('en-US', DATE));
    expect(formatDate(AT)).toMatch(/^[A-Z][a-z]{2} \d{1,2}, \d{4}$/);
    expect(formatTime(AT)).toMatch(/^\d{2}:\d{2} (AM|PM)$/);
    expect(formatDateTime(AT)).toBe(`${formatDate(AT)}, ${formatTime(AT)}`);
  });

  it('dates and times follow the locale setting, with the same fields', () => {
    for (const locale of ['en-GB', 'de-DE']) {
      set('dateLocale', locale);
      expect(formatDateTime(AT)).toBe(
        new Date(AT).toLocaleString(locale, { ...DATE, ...TIME }),
      );
      expect(formatDate(AT)).toBe(
        new Date(AT).toLocaleDateString(locale, DATE),
      );
      expect(formatTime(AT)).toBe(
        new Date(AT).toLocaleTimeString(locale, TIME),
      );
    }
  });

  it('undefined is the browser locale', () => {
    set('dateLocale', undefined);
    expect(formatDate(AT)).toBe(
      new Date(AT).toLocaleDateString(undefined, DATE),
    );
  });
});

describe('badge colours', () => {
  const statuses: SettlementStatus[] = [
    'Pending',
    'Executed',
    'Rejected',
    'Finalized',
  ];
  const legStatuses: LegStatus[] = [
    'Pending',
    'Affirmed',
    'Rejected',
    'Finalized',
  ];
  const roles: SettlementRole[] = ['sender', 'receiver', 'mediator', 'auditor'];

  it('every settlement status, leg status and role has a colour', () => {
    for (const s of statuses) expect(SETTLEMENT_STATUS_COLOR[s]).toBeTruthy();
    for (const s of legStatuses) expect(LEG_STATUS_COLOR[s]).toBeTruthy();
    for (const r of roles) expect(ROLE_COLOR[r]).toBeTruthy();
  });

  it('a status from any source is matched without case; an unknown one is gray', () => {
    for (const s of statuses) {
      expect(settlementStatusColor(s.toUpperCase())).toBe(
        SETTLEMENT_STATUS_COLOR[s],
      );
      expect(settlementStatusColor(s.toLowerCase())).toBe(
        SETTLEMENT_STATUS_COLOR[s],
      );
    }
    expect(settlementStatusColor('Something else')).toBe('gray');
    expect(settlementStatusColor('')).toBe('gray');
  });
});
