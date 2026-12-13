/**
 * Counts, block numbers and plurals, written one way (`UI_STYLE.countLocale`).
 */

import { UI_STYLE } from '@/config/uiStyle';

/** A count with the style's grouping: `1,234`. */
export function formatCount(n: number | bigint): string {
  return n.toLocaleString(UI_STYLE.countLocale);
}

/** A block number, grouped like a count. The `#` or "Block" around it is the caller's. */
export function formatBlock(n: number | bigint): string {
  return formatCount(n);
}

/** The word for `n`: `one` for exactly 1, else `many` (default `one` + "s"). */
export function pluralWord(n: number, one: string, many = `${one}s`): string {
  return n === 1 ? one : many;
}

/** The count and its word: `"1 leg"`, `"1,234 legs"`. */
export function plural(n: number, one: string, many?: string): string {
  return `${formatCount(n)} ${pluralWord(n, one, many)}`;
}
