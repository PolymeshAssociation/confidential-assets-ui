import { BREACH_CHECK_NOTE } from '@/hooks/usePasswordBreachCheck';
import { MantineProvider } from '@mantine/core';
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PasswordStrengthInput } from '../PasswordStrengthInput';

const render = (
  breachCheck: Parameters<typeof PasswordStrengthInput>[0]['breachCheck'],
) =>
  renderToString(
    h(
      MantineProvider,
      null,
      h(PasswordStrengthInput, {
        value: 'correct horse battery',
        onChange: () => {},
        breachCheck,
      }),
    ),
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PasswordStrengthInput', () => {
  it('says what the check on submit sends, and sends nothing itself', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const html = render({ result: null, checking: false });
    expect(html).toContain(BREACH_CHECK_NOTE.replace("'", '&#x27;'));
    expect(fetch).not.toHaveBeenCalled();
  });

  it('the note names the real prefix length', () => {
    expect(BREACH_CHECK_NOTE).toBe(
      "When you continue, the first 5 characters of this password's SHA-1 hash are sent to Have I Been Pwned to check for known breaches.",
    );
  });

  it('shows the submit-time result: found in breaches', () => {
    const html = render({
      result: { isBreached: true, breachCount: 3 },
      checking: false,
    });
    expect(html).toContain('This password has been found in');
  });

  it('shows the check running', () => {
    const html = render({ result: null, checking: true });
    expect(html).toContain('Checking password breach database...');
  });
});
