/**
 * The parties of decrypted legs, as every view shows them (`partyView`): a key stored in this
 * browser by its name, any other by the account and identity a chain lookup finds for it.
 *
 * A key read from a decrypted leg is sent to the node only once the user asks (`lookUp`): the
 * node learns which keys were asked about. Keys stored here, and `publicKeys` (read from public
 * chain data, such as an asset's mediators), are looked up at once. The keys asked about are
 * forgotten when no decrypted key is shown (a lock clears the legs).
 */

import type {
  LocalPartyKey,
  PartyView,
} from '@/components/settlement/legActions';
import { partyView } from '@/components/settlement/legActions';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { usePartyAccounts } from '@/hooks/usePartyAccounts';
import { normalizeHexKey, sameHex } from '@/utils/hex';
import { useCallback, useEffect, useState } from 'react';

/**
 * @param decryptedKeys - every party encryption key the decrypted legs show (`null`: hidden)
 * @param publicKeys - encryption keys from public chain data, looked up without asking
 * @returns `partyOf(key)`, `lookUp(keys)` for the user's click, and `retry(key)` after a failure
 */
export function useLegParties(
  decryptedKeys: readonly (string | null)[],
  publicKeys: readonly (string | null)[] = [],
): {
  partyOf: (encryptionKey: string | null) => PartyView;
  lookUp: (encryptionKeys: readonly (string | null)[]) => void;
  retry: (encryptionKey: string) => void;
} {
  const { keys: storedKeys } = useConfidentialKey();
  const localKeys: LocalPartyKey[] = storedKeys.map((k) => ({
    name: k.alias,
    account: k.publicKey,
    encryption: k.encryptionPublicKey,
    did: k.registeredDid,
  }));
  const [requested, setRequested] = useState<ReadonlySet<string>>(new Set());
  const nothingShown = decryptedKeys.every((k) => k === null);
  useEffect(() => {
    if (nothingShown) setRequested((r) => (r.size === 0 ? r : new Set()));
  }, [nothingShown]);

  const publicSet = new Set(
    publicKeys.filter((k): k is string => k !== null).map(normalizeHexKey),
  );
  const isRequested = (key: string) => {
    const k = normalizeHexKey(key);
    return requested.has(k) || publicSet.has(k);
  };
  const localOf = (key: string) =>
    localKeys.find((k) => sameHex(k.encryption, key));

  // A stored key whose identity is known needs no lookup; one whose identity isn't is the
  // user's own, so it is looked up without asking.
  const toLookUp = [...decryptedKeys, ...publicKeys].filter(
    (key): key is string => {
      if (key === null) return false;
      const local = localOf(key);
      if (local) return local.did === undefined;
      return isRequested(key);
    },
  );
  const { lookups, retry } = usePartyAccounts(toLookUp);
  const partyOf = (encryptionKey: string | null) =>
    partyView({
      encryptionKey,
      lookup:
        encryptionKey === null
          ? undefined
          : lookups.get(normalizeHexKey(encryptionKey)),
      localKeys,
      requested: encryptionKey !== null && isRequested(encryptionKey),
    });
  const lookUp = useCallback(
    (encryptionKeys: readonly (string | null)[]) =>
      setRequested((r) => {
        const next = new Set(r);
        for (const k of encryptionKeys)
          if (k !== null) next.add(normalizeHexKey(k));
        return next;
      }),
    [],
  );
  return { partyOf, lookUp, retry };
}
