/**
 * Wording rules for the copy tests: phrases no sentence of the app may use, and helpers to
 * check a copy module's strings against them.
 */

import { expect } from 'vitest';

/** Words the chain panel must never use: it claims no more than the sources support. */
export const BANNED_PHRASES =
  /anonym|untraceab|unlinkab|nobody can|sees nothing|completely private/i;

/**
 * Words no privacy sentence of this app uses: the demo's and the gate's copy are checked
 * against it too.
 */
export const BANNED_PRIVACY_WORDING =
  /anonym|untraceab|unlinkab|nobody can tell who|the chain sees nothing/i;

/** Fails on the first of `strings` that matches `pattern`. */
export function expectCopyClean(strings: string[], pattern: RegExp): void {
  for (const s of strings) expect(s).not.toMatch(pattern);
}

/** The values of `module` that are strings (its constant sentences, not its builders). */
export function stringExports(module: object): string[] {
  return (Object.values(module) as unknown[]).filter(
    (v): v is string => typeof v === 'string',
  );
}
