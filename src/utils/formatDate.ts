/**
 * Dates and times, written one way everywhere: "Dec 11, 2026" and "Dec 11, 2026, 08:14 PM", in
 * `UI_STYLE.dateLocale` with `UI_STYLE.dateFields` and `timeFields`, in the browser's time zone.
 * Sites never pass their own fields: change the style in `src/config/uiStyle.ts`.
 */

import { UI_STYLE } from '@/config/uiStyle';

/** A time in ms since the epoch, or a date. */
type When = number | Date;

/** Only for tests: another locale than `UI_STYLE.dateLocale`. */
export interface DateLocale {
  locale?: string;
}

const localeOf = ({ locale }: DateLocale) => locale ?? UI_STYLE.dateLocale;

/** Date and time: "Dec 11, 2026, 08:14 PM". */
export function formatDateTime(when: When, format: DateLocale = {}): string {
  return new Date(when).toLocaleString(localeOf(format), {
    ...UI_STYLE.dateFields,
    ...UI_STYLE.timeFields,
  });
}

/** The date alone: "Dec 11, 2026". */
export function formatDate(when: When, format: DateLocale = {}): string {
  return new Date(when).toLocaleDateString(
    localeOf(format),
    UI_STYLE.dateFields,
  );
}

/** The time alone: "08:14 PM". */
export function formatTime(when: When, format: DateLocale = {}): string {
  return new Date(when).toLocaleTimeString(
    localeOf(format),
    UI_STYLE.timeFields,
  );
}
