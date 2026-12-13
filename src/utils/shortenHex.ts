/**
 * The short form of a key or ID: the first `head` and last `tail` characters, after any `0x`,
 * joined by an ellipsis: `0x1234…abcd` with the defaults (4 and 4). A value too short to gain
 * anything is returned whole.
 */
export function shortenHex(
  value: string,
  opts: { head?: number; tail?: number } = {},
): string {
  const { head: headDigits = 4, tail = 4 } = opts;
  const head = (value.startsWith('0x') ? 2 : 0) + headDigits;
  if (value.length <= head + tail + 1) return value;
  return `${value.substring(0, head)}…${value.substring(value.length - tail)}`;
}
