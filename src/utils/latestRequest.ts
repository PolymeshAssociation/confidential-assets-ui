/**
 * Tracks the latest of a series of async requests, so a late answer to an older request is
 * ignored: `begin()` starts a request and returns its token, `isCurrent(token)` says whether it
 * is still the latest, and `invalidate()` makes every started request stale.
 */
export function createLatestRequest(): {
  begin: () => number;
  isCurrent: (token: number) => boolean;
  invalidate: () => void;
} {
  let latest = 0;
  return {
    begin: () => ++latest,
    isCurrent: (token) => token === latest,
    invalidate: () => {
      latest += 1;
    },
  };
}
