/**
 * Token amounts: the one module for reading and writing them.
 *
 * Amounts are integers in the token's smallest unit. `parseAmount` reads a decimal a person
 * typed; `formatAmount` writes one. Both are exact: no `Number()`.
 */

import { UI_STYLE } from '@/config/uiStyle';

/** Largest amount the library takes (`MAX_BALANCE`, 2^48 − 1). */
export const MAX_BALANCE = 2n ** 48n - 1n;

function assertDecimals(decimals: number): void {
  if (!Number.isInteger(decimals) || decimals < 0) {
    throw new Error(`Invalid decimals: ${decimals}`);
  }
}

/** Convert a raw integer amount to bigint, throwing a clear Error if it is not an integer. */
export function toBigInt(raw: string | number | bigint): bigint {
  try {
    return BigInt(raw);
  } catch {
    throw new Error(`Invalid raw amount: ${String(raw)}`);
  }
}

/** The integer part with a `,` every three digits. */
function groupThousands(integerPart: string): string {
  return integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * Write a raw amount (smallest units) as a decimal string. Exact: no `Number()`. Trailing
 * fractional zeros are trimmed ("5.5", not "5.500000").
 * @param opts.grouping - thousands separators in the integer part; default
 *   `UI_STYLE.amountGrouping`
 * @throws Error if `raw` is not an integer or `decimals` is not a non-negative integer
 * @example formatAmount(5n, 6) // "0.000005"
 */
export function formatAmount(
  raw: string | number | bigint,
  decimals: number,
  opts: { grouping?: boolean } = {},
): string {
  const value = toBigInt(raw);
  assertDecimals(decimals);
  const grouping = opts.grouping ?? UI_STYLE.amountGrouping;
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const digits = abs.toString();
  let integerPart = digits;
  let fractional = '';
  if (decimals > 0) {
    const padded = digits.padStart(decimals + 1, '0');
    integerPart = padded.slice(0, padded.length - decimals);
    fractional = padded.slice(padded.length - decimals).replace(/0+$/, '');
  }
  if (grouping) integerPart = groupThousands(integerPart);
  return `${negative ? '-' : ''}${integerPart}${fractional ? `.${fractional}` : ''}`;
}

/**
 * Parse a non-negative decimal string into its smallest unit as a bigint.
 * Exact: no floats. Zero is allowed.
 * @throws Error on empty, non-numeric or negative input, or more fractional
 *   digits than `decimals` allows
 */
export function parseAmount(input: string, decimals: number): bigint {
  assertDecimals(decimals);
  const text = input.trim();
  const match = /^(?:(\d+)(?:\.(\d*))?|\.(\d+))$/.exec(text);
  if (!match) {
    throw new Error(`Invalid amount: ${JSON.stringify(input)}`);
  }
  const integerPart = match[1] ?? '0';
  const fractionalPart = match[2] ?? match[3] ?? '';
  if (fractionalPart.length > decimals) {
    throw new Error(
      `Too many decimal places: ${input} (maximum ${decimals} allowed)`,
    );
  }
  return BigInt(integerPart + fractionalPart.padEnd(decimals, '0'));
}
