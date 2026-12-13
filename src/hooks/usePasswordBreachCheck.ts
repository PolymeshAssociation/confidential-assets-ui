import { ENABLE_BREACH_CHECK } from '@/config/passwordConfig';
import type { BreachCheckResult } from '@/types/password';
import { checkPasswordBreach } from '@/utils/passwordValidation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLatestRequest } from './useLatestRequest';

/**
 * Shown under a new password field while the breach check is on. `checkPasswordBreach` sends the
 * first 5 hex characters of the password's SHA-1 hash.
 */
export const BREACH_CHECK_NOTE =
  "When you continue, the first 5 characters of this password's SHA-1 hash are sent to Have I Been Pwned to check for known breaches.";

export interface PasswordBreachCheck {
  /** The check's result for the password as it is now; `null` until it is checked. */
  result: BreachCheckResult | null;
  checking: boolean;
  /**
   * Call when the form is submitted, before the password is used. Checks the password once:
   * resolves `true` when the submit may go on (not found, the check is off or could not run, or
   * this password's warning was already shown), and `false` when it stops the submit to show the
   * "found in breaches" warning for the first time, or the password changed. A check that could
   * not run (offline) leaves its result for the form's note, without stopping the submit.
   */
  confirm: () => Promise<boolean>;
}

/**
 * The Have I Been Pwned check of a new password, run on submit only: nothing is sent while the
 * password is typed. A changed password clears the result. The password itself is not kept.
 */
export function usePasswordBreachCheck(password: string): PasswordBreachCheck {
  const [result, setResult] = useState<BreachCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const latest = useLatestRequest();
  // Read by `confirm` without waiting for a render.
  const state = useRef<{ result: BreachCheckResult | null; checking: boolean }>(
    { result: null, checking: false },
  );

  useEffect(() => {
    latest.invalidate();
    state.current = { result: null, checking: false };
    setResult(null);
    setChecking(false);
  }, [password, latest]);

  const confirm = useCallback(async () => {
    if (state.current.checking) return false;
    if (state.current.result) return true;
    if (!ENABLE_BREACH_CHECK) {
      const off = { isBreached: false, breachCount: 0, disabled: true };
      state.current = { result: off, checking: false };
      setResult(off);
      return true;
    }
    const token = latest.begin();
    state.current = { result: null, checking: true };
    setChecking(true);
    const checked = await checkPasswordBreach(password);
    if (!latest.isCurrent(token)) return false;
    state.current = { result: checked, checking: false };
    setResult(checked);
    setChecking(false);
    return Boolean(checked.error) || !checked.isBreached;
  }, [password, latest]);

  return { result, checking, confirm };
}
