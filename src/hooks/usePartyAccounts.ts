/**
 * Looks up the account and identity behind each party encryption key of the transfer details
 * (`queryPartyAccount`). Each key is looked up once per chain connection and kept for the page's
 * life; a failed one can be retried. Every lookup sends the key to the RPC node.
 */

import { usePolymesh } from '@/hooks/usePolymesh';
import { queryPartyAccount } from '@/services/confidential/settlement';
import type { PartyLookupState } from '@/types/lookup';
import { normalizeHexKey } from '@/utils/hex';
import { fromListSignature, listSignature } from '@/utils/listSignature';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export type PartyLookup = PartyLookupState;

/** Results by `${genesisHash}:${encryptionKey}`, shared by every modal of the page. */
const results = new Map<string, PartyLookup>();

/**
 * Looks up each key once per connection; `retry(key)` runs a failed one again.
 * `lookups` is keyed by the normalised key (`normalizeHexKey`).
 */
export function usePartyAccounts(encryptionKeys: readonly string[]): {
  lookups: ReadonlyMap<string, PartyLookup>;
  retry: (encryptionKey: string) => void;
} {
  const { polkadotApi, genesisHash } = usePolymesh();
  // A copy of `results`, renewed whenever a result changes, so the page re-renders.
  const [snapshot, setSnapshot] = useState(() => new Map(results));
  const publish = useCallback(() => setSnapshot(new Map(results)), []);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // A new array with the same keys is the same request.
  const signature = listSignature(encryptionKeys.map(normalizeHexKey));
  const keys = useMemo(() => fromListSignature(signature), [signature]);

  const lookup = useCallback(
    (key: string, force: boolean) => {
      if (!polkadotApi || !genesisHash) return;
      const cacheKey = `${genesisHash}:${key}`;
      const known = results.get(cacheKey);
      if (known && !(force && known.status === 'failed')) return;
      results.set(cacheKey, { status: 'loading' });
      publish();
      queryPartyAccount(polkadotApi, key).then(
        (account) => {
          results.set(cacheKey, { status: 'done', account });
          if (mounted.current) publish();
        },
        (err: unknown) => {
          console.warn('[Party accounts] lookup failed:', err);
          results.set(cacheKey, { status: 'failed' });
          if (mounted.current) publish();
        },
      );
    },
    [genesisHash, polkadotApi, publish],
  );

  useEffect(() => {
    for (const key of keys) lookup(key, false);
  }, [keys, lookup]);

  const lookups = useMemo(() => {
    const map = new Map<string, PartyLookup>();
    if (!genesisHash) return map;
    for (const key of keys) {
      const found = snapshot.get(`${genesisHash}:${key}`);
      if (found) map.set(key, found);
    }
    return map;
  }, [keys, genesisHash, snapshot]);

  const retry = useCallback(
    (encryptionKey: string) => lookup(normalizeHexKey(encryptionKey), true),
    [lookup],
  );

  return { lookups, retry };
}
