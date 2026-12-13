/**
 * The account and asset trees' public sizes at the finalized block (`readTreeSizes`), read
 * when the page opens, every 30 s, and on `reload`. Needs no wallet and no key.
 */

import { useLatestRequest } from '@/hooks/useLatestRequest';
import { usePolymesh } from '@/hooks/usePolymesh';
import type { TreeSizes } from '@/services/confidential/observer';
import { readTreeSizes } from '@/services/confidential/observer';
import { getErrorMessage } from '@/utils/error';
import { useCallback, useEffect, useState } from 'react';

const REFRESH_MS = 30_000;

export function useTreeSizes(): {
  sizes: TreeSizes | null;
  error: string | null;
  reload: () => void;
} {
  const { polkadotApi } = usePolymesh();
  const [sizes, setSizes] = useState<TreeSizes | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useLatestRequest();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!polkadotApi) return;
    const read = () => {
      const token = latest.begin();
      readTreeSizes(polkadotApi).then(
        (s) => {
          if (!latest.isCurrent(token)) return;
          setSizes(s);
          setError(null);
        },
        (e: unknown) => {
          if (!latest.isCurrent(token)) return;
          setError(getErrorMessage(e));
        },
      );
    };
    read();
    const timer = setInterval(read, REFRESH_MS);
    return () => {
      clearInterval(timer);
      latest.invalidate();
    };
  }, [polkadotApi, latest, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { sizes, error, reload };
}
