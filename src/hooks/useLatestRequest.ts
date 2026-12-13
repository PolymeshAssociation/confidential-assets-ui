import { createLatestRequest } from '@/utils/latestRequest';
import { useEffect, useState } from 'react';

/**
 * A `createLatestRequest` tracker for the component's life: every request started is stale
 * after unmount.
 */
export function useLatestRequest(): ReturnType<typeof createLatestRequest> {
  const [latest] = useState(createLatestRequest);
  useEffect(() => () => latest.invalidate(), [latest]);
  return latest;
}
