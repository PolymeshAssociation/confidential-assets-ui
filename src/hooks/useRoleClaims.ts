/**
 * Role requirements and role claims, read from the chain (`roleClaims.ts`). No subscription:
 * read on mount, on `retry`, and (Create Asset) at submit with `recheck`. Every lookup sends
 * the identities and keys looked at to the RPC node; all of it is public chain data.
 */

import { useChainLookup } from '@/hooks/useChainLookup';
import { useLatestRequest } from '@/hooks/useLatestRequest';
import { usePolymesh } from '@/hooks/usePolymesh';
import type {
  AssetRoleClaims,
  AssetRoleSubjects,
  IdentityRoleClaims,
  RoleClaimsAt,
} from '@/services/confidential/roleClaims';
import {
  isGated,
  queryAssetRoleClaims,
  queryIdentityRoleClaims,
  queryRoleRequirements,
} from '@/services/confidential/roleClaims';
import type { RoleLookup } from '@/types/lookup';
import { isHex32Lower, normalizeHexKey } from '@/utils/hex';
import type { createLatestRequest } from '@/utils/latestRequest';
import { fromListSignature, listSignature } from '@/utils/listSignature';
import { useCallback, useEffect, useMemo, useState } from 'react';

export type { RoleLookup };

/** Create Asset's manual key fields change per keystroke. */
const ASSET_ROLE_DEBOUNCE_MS = 300;

/** The normalised, well-formed (0x + 64 hex), distinct, sorted keys of `keys`. */
export function wellFormedKeys(keys: readonly string[]): string[] {
  return [...new Set(keys.map(normalizeHexKey))]
    .filter((k) => isHex32Lower(k))
    .sort();
}

/**
 * The request `subjects` stands for: the same creator and the same well-formed keys give the
 * same signature, whatever their order. '' for nothing to look up.
 */
export function assetSubjectsSignature(
  subjects: AssetRoleSubjects | null,
): string {
  if (!subjects) return '';
  const auditors = wellFormedKeys(subjects.auditors);
  const mediators = wellFormedKeys(subjects.mediators);
  const creator = subjects.creatorDid ?? '';
  if (!creator && auditors.length + mediators.length === 0) return '';
  return JSON.stringify([creator, auditors, mediators]);
}

function subjectsOf(signature: string): AssetRoleSubjects {
  const [creator, auditors, mediators] = JSON.parse(signature) as [
    string,
    string[],
    string[],
  ];
  return { ...(creator ? { creatorDid: creator } : {}), auditors, mediators };
}

/**
 * A fresh read that replaces any read in flight: it takes a new request token (so an older
 * answer is dropped), and settles the lookup either way, `ready` or `failed`, unless a newer
 * request has started meanwhile (that one settles it). Rethrows the read's error.
 */
export async function recheckInto<T>(
  read: () => Promise<T>,
  latest: ReturnType<typeof createLatestRequest>,
  setLookup: (lookup: RoleLookup<T>) => void,
): Promise<T> {
  const token = latest.begin();
  try {
    const value = await read();
    if (latest.isCurrent(token)) setLookup({ state: 'ready', value });
    return value;
  } catch (err) {
    if (latest.isCurrent(token)) setLookup({ state: 'failed' });
    throw err;
  }
}

/** The last requirements read per genesis hash, shown while they are read again. */
const requirementsByChain = new Map<string, RoleClaimsAt>();

/**
 * The chain's role requirements, read once per mount. `gated` is false until a ready value
 * says otherwise, so nothing renders while loading or after a failure.
 */
export function useRoleRequirements(): {
  lookup: RoleLookup<RoleClaimsAt>;
  gated: boolean;
  retry: () => void;
} {
  const { genesisHash } = usePolymesh();
  const { lookup, retry } = useChainLookup(
    genesisHash ? queryRoleRequirements : null,
    genesisHash ?? '',
    'Role requirements',
    {
      known: genesisHash ? requirementsByChain.get(genesisHash) : undefined,
      onValue: (value) => {
        if (genesisHash) requirementsByChain.set(genesisHash, value);
      },
    },
  );
  const gated = lookup.state === 'ready' && isGated(lookup.value.requirements);
  return { lookup, gated, retry };
}

/** All three roles for each identity in `dids` (Home card, Keys page). One read per DID. */
export function useIdentitiesRoleClaims(dids: readonly string[]): {
  lookups: ReadonlyMap<string, RoleLookup<IdentityRoleClaims>>;
  retry: () => void;
} {
  const { polkadotApi } = usePolymesh();
  const signature = listSignature(dids);
  const [lookups, setLookups] = useState<
    ReadonlyMap<string, RoleLookup<IdentityRoleClaims>>
  >(new Map());
  const [attempt, setAttempt] = useState(0);
  const latest = useLatestRequest();

  useEffect(() => {
    const token = latest.begin();
    const list = fromListSignature(signature);
    if (!polkadotApi || list.length === 0) {
      setLookups(new Map());
      return;
    }
    const next = new Map<string, RoleLookup<IdentityRoleClaims>>(
      list.map((did) => [did, { state: 'loading' }]),
    );
    setLookups(new Map(next));
    for (const did of list) {
      queryIdentityRoleClaims(polkadotApi, did).then(
        (value) => {
          if (!latest.isCurrent(token)) return;
          next.set(did, { state: 'ready', value });
          setLookups(new Map(next));
        },
        (err: unknown) => {
          console.warn('[Role claims] lookup failed:', err);
          if (!latest.isCurrent(token)) return;
          next.set(did, { state: 'failed' });
          setLookups(new Map(next));
        },
      );
    }
  }, [polkadotApi, signature, attempt, latest]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { lookups, retry };
}

/** All three roles for one identity. `did` null: idle. */
export function useIdentityRoleClaims(did: string | null): {
  lookup: RoleLookup<IdentityRoleClaims>;
  retry: () => void;
} {
  const dids = useMemo(() => (did ? [did] : []), [did]);
  const { lookups, retry } = useIdentitiesRoleClaims(dids);
  const lookup: RoleLookup<IdentityRoleClaims> = (did && lookups.get(did)) || {
    state: did ? 'loading' : 'idle',
  };
  return { lookup, retry };
}

/**
 * The role rows of an asset's creator and picked keys (Create Asset), read
 * `ASSET_ROLE_DEBOUNCE_MS` after the subjects stop changing. Only well-formed keys are looked
 * up. `subjects` null, or nothing to look up: idle.
 */
export function useAssetRoleClaims(subjects: AssetRoleSubjects | null): {
  lookup: RoleLookup<AssetRoleClaims>;
  retry: () => void;
  /** A fresh read, for the submit click; it also updates `lookup`. Rejects on a chain error. */
  recheck: () => Promise<AssetRoleClaims>;
} {
  const { polkadotApi } = usePolymesh();
  const signature = assetSubjectsSignature(subjects);
  const { lookup, retry, latest, setLookup } = useChainLookup(
    signature
      ? (api) => queryAssetRoleClaims(api, subjectsOf(signature))
      : null,
    signature,
    'Asset role claims',
    { debounceMs: ASSET_ROLE_DEBOUNCE_MS },
  );

  const recheck = useCallback(async () => {
    if (!polkadotApi) throw new Error('Not connected to the chain');
    const subjectsNow = signature
      ? subjectsOf(signature)
      : { auditors: [], mediators: [] };
    return recheckInto(
      () => queryAssetRoleClaims(polkadotApi, subjectsNow),
      latest,
      setLookup,
    );
  }, [polkadotApi, signature, latest, setLookup]);

  return { lookup, retry, recheck };
}
