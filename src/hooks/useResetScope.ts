/**
 * For a view that holds decrypted values and resets them when its scope (the selected key, the
 * transfer, the network) changes. The reset runs in an effect, and the render after a change
 * comes before it: until the reset for the current scope has run, the view must show nothing it
 * holds, because those values belong to the earlier scope.
 *
 * `reset` runs after the commit of each render whose scope changed (as an effect with `scope`
 * as its dependencies would; values compared with `Object.is`). The result says whether it has
 * run for the scope of this render.
 */

import { useEffect, useState } from 'react';

export function useResetScope(
  reset: () => void,
  scope: readonly unknown[],
): boolean {
  const [resetFor, setResetFor] = useState<readonly unknown[] | null>(null);
  useEffect(() => {
    reset();
    setResetFor(scope);
    // The scope is the dependency list; `reset` is the one of the render that changed it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, scope);
  return (
    resetFor !== null &&
    resetFor.length === scope.length &&
    resetFor.every((value, i) => Object.is(value, scope[i]))
  );
}
