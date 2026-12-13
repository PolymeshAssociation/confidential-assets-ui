/** `list` with `value` added, or removed if it is there: a check box in a filter menu. */
export function toggleItem<T>(list: readonly T[], value: T): T[] {
  return list.includes(value)
    ? list.filter((v) => v !== value)
    : [...list, value];
}
