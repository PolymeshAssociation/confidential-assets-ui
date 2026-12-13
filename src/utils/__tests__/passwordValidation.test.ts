import { afterEach, describe, expect, it, vi } from 'vitest';

describe('checkPasswordBreach', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('reports that nothing was checked when the check is turned off', async () => {
    vi.stubEnv('VITE_ENABLE_BREACH_CHECK', 'false');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { checkPasswordBreach } = await import('../passwordValidation');

    expect(await checkPasswordBreach('correct horse battery')).toEqual({
      isBreached: false,
      breachCount: 0,
      disabled: true,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reports an error, not a clean result, when the service fails', async () => {
    vi.stubEnv('VITE_ENABLE_BREACH_CHECK', 'true');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, text: async () => '' }),
    );
    const { checkPasswordBreach } = await import('../passwordValidation');

    const result = await checkPasswordBreach('correct horse battery');
    expect(result.isBreached).toBe(false);
    expect(result.error).toBeTruthy();
    expect(result.disabled).toBeUndefined();
  });
});

describe('checkPasswordBreach timeout', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('gives up after the timeout and reports that the check could not run', async () => {
    vi.stubEnv('VITE_ENABLE_BREACH_CHECK', 'true');
    // A fetch that never answers, but rejects when its signal aborts
    const fetchMock = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { checkPasswordBreach, BREACH_CHECK_TIMEOUT_MS } = await import(
      '../passwordValidation'
    );
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    const pending = checkPasswordBreach('correct horse battery');
    // The SHA-1 digest runs first: wait for the request (and its timeout) to start
    while (fetchMock.mock.calls.length === 0) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    await vi.advanceTimersByTimeAsync(BREACH_CHECK_TIMEOUT_MS);
    const result = await pending;

    expect(result.isBreached).toBe(false);
    expect(result.error).toMatch(/did not answer in time/);
    expect(result.disabled).toBeUndefined();
  });
});
