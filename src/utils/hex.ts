/**
 * Hex primitives: the 32-byte pattern, the `0x` prefix, comparing keys and byte length.
 *
 * Case rule: the library writes hex as `0x` + lowercase. Values read back from the library or
 * the chain are checked with `HEX32_LOWER`; values a person types or a file holds are checked
 * with `HEX32_ANY_CASE`. Each check keeps the rule it had; the two are not merged.
 */

/** `0x` + 64 lowercase hex digits: a 32-byte value as the library writes it. */
export const HEX32_LOWER = /^0x[0-9a-f]{64}$/;

/** `0x` + 64 hex digits of either case. */
export const HEX32_ANY_CASE = /^0x[0-9a-fA-F]{64}$/;

/** True for `0x` + 64 lowercase hex digits. */
export function isHex32Lower(value: string): boolean {
  return HEX32_LOWER.test(value);
}

/** True for `0x` + 64 hex digits of either case. */
export function isHex32(value: string): boolean {
  return HEX32_ANY_CASE.test(value);
}

/** `0x` + lowercase hex, for comparing keys written by different sources. */
export function normalizeHexKey(key: string): string {
  const trimmed = key.trim();
  const body = /^0x/i.test(trimmed) ? trimmed.slice(2) : trimmed;
  return `0x${body.toLowerCase()}`;
}

/** The value with a leading `0x`, added only if it has none. Case is kept. */
export function with0x(value: string): string {
  return value.startsWith('0x') ? value : `0x${value}`;
}

/** The value without its leading `0x`, if it has one. Case is kept. */
export function without0x(value: string): string {
  return value.startsWith('0x') ? value.slice(2) : value;
}

/** True when two hex values are the same key, ignoring case, spaces at the ends and `0x`. */
export function sameHex(a: string, b: string): boolean {
  return normalizeHexKey(a) === normalizeHexKey(b);
}

/** The byte length of a `0x` hex string. */
export function hexByteLength(hex: string): number {
  return Math.floor((hex.length - (hex.startsWith('0x') ? 2 : 0)) / 2);
}
