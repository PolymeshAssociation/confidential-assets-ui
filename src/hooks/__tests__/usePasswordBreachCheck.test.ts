/**
 * The password breach check sends nothing while the password is typed: it runs once, when the
 * form is submitted. A found password or a check that could not run stops that submit once, to
 * show the warning; submitting the same password again goes on without a new request.
 */

import type { HostlessHook } from '@/test/hostlessRoot';
import { renderHostlessHook } from '@/test/hostlessRoot';
import type { BreachCheckResult } from '@/types/password';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PasswordBreachCheck } from '../usePasswordBreachCheck';

const cfg = vi.hoisted(() => ({ enabled: true }));
vi.mock('@/config/passwordConfig', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config/passwordConfig')>()),
  get ENABLE_BREACH_CHECK() {
    return cfg.enabled;
  },
}));

const breach = vi.hoisted(() => ({
  answer: null as null | ((r: BreachCheckResult) => void),
  calls: [] as string[],
}));
vi.mock('@/utils/passwordValidation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/passwordValidation')>()),
  checkPasswordBreach: (password: string) => {
    breach.calls.push(password);
    return new Promise<BreachCheckResult>((resolve) => {
      breach.answer = resolve;
    });
  },
}));

const CLEAN: BreachCheckResult = { isBreached: false, breachCount: 0 };
const FOUND: BreachCheckResult = { isBreached: true, breachCount: 3 };
const FAILED: BreachCheckResult = {
  isBreached: false,
  breachCount: 0,
  error: 'The breach check service could not be reached.',
};

let password = '';
let hook: HostlessHook<PasswordBreachCheck>;

async function type(next: string) {
  password = next;
  await hook.rerender();
}

/** Submits: starts `confirm`, answers the request with `result` (if one was sent). */
async function submit(result?: BreachCheckResult): Promise<boolean> {
  const sentBefore = breach.calls.length;
  let done!: Promise<boolean>;
  await act(async () => {
    done = hook.current().confirm();
  });
  if (result && breach.calls.length > sentBefore) {
    await act(async () => {
      breach.answer!(result);
      await done;
    });
  }
  return done;
}

beforeEach(async () => {
  cfg.enabled = true;
  breach.calls = [];
  breach.answer = null;
  password = '';
  const { usePasswordBreachCheck } = await import('../usePasswordBreachCheck');
  hook = await renderHostlessHook(() => usePasswordBreachCheck(password));
});
afterEach(async () => {
  await hook.unmount();
  vi.unstubAllGlobals();
});

describe('usePasswordBreachCheck', () => {
  it('sends nothing while the password is typed', async () => {
    for (const p of ['correct', 'correct horse', 'correct horse battery']) {
      await type(p);
    }
    expect(breach.calls).toEqual([]);
    expect(hook.current().result).toBeNull();
    expect(hook.current().checking).toBe(false);
  });

  it('a password not found: one check on submit, and the submit goes on', async () => {
    await type('correct horse battery');
    expect(await submit(CLEAN)).toBe(true);
    expect(breach.calls).toEqual(['correct horse battery']);
    expect(hook.current().result).toEqual(CLEAN);
    expect(hook.current().checking).toBe(false);
  });

  it('shows "checking" while the check runs', async () => {
    await type('correct horse battery');
    await act(async () => {
      void hook.current().confirm();
    });
    expect(hook.current().checking).toBe(true);
    await act(async () => breach.answer!(CLEAN));
    expect(hook.current().checking).toBe(false);
  });

  it('found in breaches: the first submit stops to show it; the next goes on, with no new request', async () => {
    await type('password1234');
    expect(await submit(FOUND)).toBe(false);
    expect(hook.current().result).toEqual(FOUND);
    expect(await submit()).toBe(true);
    expect(breach.calls).toEqual(['password1234']);
  });

  it('the check failed (offline): the submit goes on, and the result is kept for the note', async () => {
    await type('password1234');
    expect(await submit(FAILED)).toBe(true);
    expect(hook.current().result).toEqual(FAILED);
    expect(breach.calls).toEqual(['password1234']);
  });

  it('a changed password clears the result and is checked again on submit', async () => {
    await type('password1234');
    expect(await submit(FOUND)).toBe(false);
    await type('password12345');
    expect(hook.current().result).toBeNull();
    expect(breach.calls).toHaveLength(1);
    expect(await submit(CLEAN)).toBe(true);
    expect(breach.calls).toEqual(['password1234', 'password12345']);
  });

  it('a password changed during the check: that submit stops, its answer is dropped', async () => {
    await type('password1234');
    let done!: Promise<boolean>;
    await act(async () => {
      done = hook.current().confirm();
    });
    await type('password12345');
    await act(async () => breach.answer!(FOUND));
    expect(await done).toBe(false);
    expect(hook.current().result).toBeNull();
    expect(hook.current().checking).toBe(false);
  });

  it('a second submit while checking starts no second request', async () => {
    await type('password1234');
    await act(async () => {
      void hook.current().confirm();
    });
    let second!: boolean;
    await act(async () => {
      second = await hook.current().confirm();
    });
    expect(second).toBe(false);
    expect(breach.calls).toHaveLength(1);
  });

  it('with the check turned off: nothing is sent, the submit goes on', async () => {
    cfg.enabled = false;
    await type('password1234');
    expect(await submit()).toBe(true);
    expect(breach.calls).toEqual([]);
    expect(hook.current().result).toEqual({
      isBreached: false,
      breachCount: 0,
      disabled: true,
    });
  });
});
