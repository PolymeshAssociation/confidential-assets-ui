/**
 * A list's identity as one string: the distinct values, sorted (`compare`, default the string
 * order), joined with commas. The same values in any order or count give the same signature.
 * Values must not contain a comma.
 */
export function listSignature(
  values: readonly string[],
  compare?: (a: string, b: string) => number,
): string {
  return [...new Set(values)].sort(compare).join(',');
}

/** The values of a `listSignature`, in its order. */
export function fromListSignature(signature: string): string[] {
  return signature ? signature.split(',') : [];
}
