/**
 * Type definitions for password validation
 */

export type PasswordStrength = 'weak' | 'fair' | 'good' | 'strong';

export interface BreachCheckResult {
  isBreached: boolean;
  breachCount: number;
  /** Set when the check could not run: the password was not checked. */
  error?: string;
  /** True when the check is turned off (`VITE_ENABLE_BREACH_CHECK=false`): nothing was checked. */
  disabled?: boolean;
}

export interface PasswordValidationResult {
  isValid: boolean;
  error: string | null;
  strength: PasswordStrength;
  breachCheck?: BreachCheckResult;
}
