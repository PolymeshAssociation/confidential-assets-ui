/**
 * Who froze each listed asset, live: one `confidentialAssets.assetFrozen.multi` subscription
 * over the ids, renewed when the set of ids changes. A missing id is not known (not read yet, or
 * the subscription failed): it is never reported as "not frozen".
 */

import { usePolymesh } from '@/hooks/usePolymesh';
import type { FreezeOrigin } from '@/services/confidential/setAssetFrozen';
import { subscribeAssetFreezes } from '@/services/confidential/setAssetFrozen';
import { fromListSignature, listSignature } from '@/utils/listSignature';
import { useEffect, useMemo, useState } from 'react';

/** By asset ID: who froze it, null when not frozen. Missing: not known. */
export type FreezeStates = ReadonlyMap<string, FreezeOrigin | null>;

const NONE: FreezeStates = new Map();

/** The map from the ids and the `Option<FreezeOrigin>` codecs' plain values. Pure. */
export function freezeStatesFrom(
  ids: readonly string[],
  values: readonly (FreezeOrigin | null)[],
): FreezeStates {
  return new Map(ids.map((id, i) => [id, values[i] ?? null]));
}

/** The sorted, distinct ids as one string: the subscription's identity. */
export function freezeIdsSignature(ids: readonly string[]): string {
  return listSignature(ids, (a, b) => Number(a) - Number(b));
}

export function useAssetFreezeStates(
  assetIds: readonly string[],
): FreezeStates {
  const { polkadotApi } = usePolymesh();
  const signature = freezeIdsSignature(assetIds);
  const [states, setStates] = useState<{
    signature: string;
    map: FreezeStates;
  }>({ signature: '', map: NONE });

  useEffect(() => {
    const ids = fromListSignature(signature);
    if (!polkadotApi || ids.length === 0) return;
    let live = true;
    let unsubscribe: (() => void) | undefined;
    subscribeAssetFreezes(polkadotApi, ids, (values) => {
      if (!live) return;
      setStates({ signature, map: freezeStatesFrom(ids, values) });
    }).then(
      (unsub) => {
        if (live) unsubscribe = unsub;
        else unsub();
      },
      (err: unknown) => {
        console.warn('[Asset freeze] subscription failed:', err);
        if (live) setStates({ signature, map: NONE });
      },
    );
    return () => {
      live = false;
      unsubscribe?.();
    };
  }, [polkadotApi, signature]);

  // States of another id set (or another connection) are not shown.
  return useMemo(
    () => (states.signature === signature && polkadotApi ? states.map : NONE),
    [states, signature, polkadotApi],
  );
}
