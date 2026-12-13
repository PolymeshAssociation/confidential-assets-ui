/**
 * The style choices that are the user's to flip, in one place.
 *
 * Change a value here to change it on every screen that uses it. Nothing else in the app should
 * hard-code these choices.
 *
 * Case rule: every heading, label, button and badge is written in sentence case ("Create
 * transfer", not "Create Transfer"). Proper names (Polymesh, DART) and on-chain names keep their
 * own case. This is a rule for the copy itself, so it cannot be switched here at runtime.
 *
 * Copy-module rule: user-visible sentences of a feature live in that feature's `*Copy.ts` module,
 * next to its components, not inline in the JSX.
 */

import type {
  LegStatus,
  SettlementRole,
  SettlementStatus,
} from '@/types/settlement';

export interface UiStyle {
  /** Thousands separators in token amounts (`1,000` vs `1000`). */
  amountGrouping: boolean;
  /** Locale for counts and block numbers. */
  countLocale: string;
  /** Locale for dates and times; `undefined` is the browser's. The time zone is the browser's. */
  dateLocale: string | undefined;
  /** The fields of every date: "Dec 11, 2026" in `en-US`. */
  dateFields: Readonly<Intl.DateTimeFormatOptions>;
  /** The fields of every time: "08:14 PM" in `en-US`. */
  timeFields: Readonly<Intl.DateTimeFormatOptions>;
}

export const UI_STYLE: Readonly<UiStyle> = {
  amountGrouping: false,
  countLocale: 'en-US',
  dateLocale: 'en-US',
  dateFields: { year: 'numeric', month: 'short', day: 'numeric' },
  timeFields: { hour: '2-digit', minute: '2-digit' },
};

/** Badge colour of a settlement's status. */
export const SETTLEMENT_STATUS_COLOR: Record<SettlementStatus, string> = {
  Pending: 'yellow',
  Executed: 'green',
  Rejected: 'gray',
  Finalized: 'gray',
};

/**
 * Badge colour of a settlement status written by any source, compared without case. Gray for a
 * status outside `SettlementStatus`.
 */
export function settlementStatusColor(status: string): string {
  const key = (Object.keys(SETTLEMENT_STATUS_COLOR) as SettlementStatus[]).find(
    (s) => s.toLowerCase() === status.toLowerCase(),
  );
  return key ? SETTLEMENT_STATUS_COLOR[key] : 'gray';
}

/** Badge colour of a leg party's affirmation status. */
export const LEG_STATUS_COLOR: Record<LegStatus, string> = {
  Pending: 'yellow',
  Affirmed: 'green',
  Rejected: 'red',
  Finalized: 'blue',
};

/** Badge colour of a role in a leg. */
export const ROLE_COLOR: Record<SettlementRole, string> = {
  sender: 'blue',
  receiver: 'green',
  mediator: 'orange',
  auditor: 'grape',
};

/** Default look of every badge (the theme's `Badge` default props). */
export const BADGE_DEFAULTS = { variant: 'light', size: 'sm' } as const;

/** Weight of the small upper-case section labels (`SectionLabel`). */
export const SECTION_LABEL_WEIGHT = 700;
