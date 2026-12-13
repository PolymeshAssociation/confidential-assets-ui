/**
 * Durations in words: approximate ("about how long") and exact ("the chain's limit").
 */

import { plural } from './formatText';

/** "3 minutes", from ms, rounded to a whole unit: seconds, minutes, hours or days. */
export function approxDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 90) return plural(seconds, 'second');
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return plural(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (hours < 48) return plural(hours, 'hour');
  return plural(Math.round(hours / 24), 'day');
}

/** A duration in whole hours, else minutes, else seconds: 86 400 000 → '24 hours'. */
export function exactDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds > 0 && seconds % 3600 === 0)
    return plural(seconds / 3600, 'hour');
  if (seconds > 0 && seconds % 60 === 0) return plural(seconds / 60, 'minute');
  return plural(seconds, 'second');
}
