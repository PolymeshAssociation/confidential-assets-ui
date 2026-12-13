/** Sorting rules shared by the list pages (Assets, Transfers). */

export type SortDirection = 'asc' | 'desc';

export interface SortState<F extends string> {
  field: F;
  direction: SortDirection;
}

/** `comparison` for an ascending sort, negated for a descending one. */
export function directed(comparison: number, direction: SortDirection): number {
  return direction === 'asc' ? comparison : -comparison;
}

/** -1, 0 or 1 for two bigints (u64 amounts are compared as bigint, never as a float). */
export function compareBigInt(a: bigint, b: bigint): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The other direction. */
export function flipDirection(direction: SortDirection): SortDirection {
  return direction === 'asc' ? 'desc' : 'asc';
}

/**
 * A click on a sortable column header: the same field flips the direction, another field sorts
 * by it ascending.
 */
export function nextSort<F extends string>(
  current: SortState<F>,
  field: F,
): SortState<F> {
  return current.field === field
    ? { field, direction: flipDirection(current.direction) }
    : { field, direction: 'asc' };
}
