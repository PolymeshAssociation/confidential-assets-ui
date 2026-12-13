/**
 * The bounds of every key-holder decryption (`tryDecryptAsMediatorOrAuditor`) of the selected
 * key: the transfer details, a finalized transfer's legs, the observer's key mode and the
 * auditor and mediator console all read them here, so they use one bound.
 *
 * `maxAmount` follows the key's setting (`oversightSettings.ts`, default `supply`); the supply
 * bound is a scan of every asset's keys and supply, cached for `SUPPLY_BOUND_TTL_MS` per
 * network and account (or re-read with `refresh`). `maxAssetId` (`nextAssetId - 1`) is read
 * fresh on every call: it is one cheap query, and a stale one would hide a new asset's legs.
 */

import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { usePolymesh } from '@/hooks/usePolymesh';
import type { KeyHolderKeys } from '@/services/confidential/keyHolderAssets';
import {
  FALLBACK_DECRYPT_MAX_AMOUNT,
  queryMaxAssetId,
  querySupplyBound,
} from '@/services/confidential/keyHolderAssets';
import type { LegDecryptBounds } from '@/services/confidential/settlement';
import { ownerKey } from '@/services/session/activityCache';
import type { MaxAmountSetting } from '@/services/storage/oversightSettings';
import {
  DEFAULT_MAX_AMOUNT_SETTING,
  loadMaxAmountSetting,
  parseCustomAmount,
  saveMaxAmountSetting,
  subscribeMaxAmountSettings,
} from '@/services/storage/oversightSettings';
import type { ApiPromise } from '@polkadot/api';
import { useCallback, useMemo, useSyncExternalStore } from 'react';

/** How long the supply bound read from chain is reused (supplies change with mints). */
const SUPPLY_BOUND_TTL_MS = 30_000;

const supplyCache = new Map<
  string,
  { at: number; promise: Promise<bigint | null> }
>();

/** The supply bound, shared by every caller for `SUPPLY_BOUND_TTL_MS`. */
function cachedSupplyBound(
  polkadotApi: ApiPromise,
  cacheKey: string,
  keys: KeyHolderKeys,
  refresh: boolean,
): Promise<bigint | null> {
  const cached = supplyCache.get(cacheKey);
  if (!refresh && cached && Date.now() - cached.at < SUPPLY_BOUND_TTL_MS) {
    return cached.promise;
  }
  const promise = querySupplyBound(polkadotApi, keys);
  supplyCache.set(cacheKey, { at: Date.now(), promise });
  return promise;
}

/** The `maxAmount` a setting gives, reading the supply bound only for `supply`. */
export async function resolveMaxAmount(
  setting: MaxAmountSetting,
  supplyBound: () => Promise<bigint | null>,
): Promise<bigint | null> {
  switch (setting.mode) {
    case 'none':
      return null;
    case 'custom':
      return (
        parseCustomAmount(setting.custom ?? '') ?? FALLBACK_DECRYPT_MAX_AMOUNT
      );
    default:
      return supplyBound();
  }
}

/** Both bounds for `keys` under `setting`; never throws. */
export async function resolveKeyHolderBounds(
  polkadotApi: ApiPromise,
  keys: KeyHolderKeys,
  setting: MaxAmountSetting,
  supplyBound: () => Promise<bigint | null> = () =>
    querySupplyBound(polkadotApi, keys),
): Promise<LegDecryptBounds> {
  const [maxAmount, maxAssetId] = await Promise.all([
    resolveMaxAmount(setting, supplyBound),
    queryMaxAssetId(polkadotApi),
  ]);
  return { maxAmount, maxAssetId };
}

export function useKeyHolderBounds(): {
  setting: MaxAmountSetting;
  setSetting: (setting: MaxAmountSetting) => void;
  /** The bounds now; `refresh` re-reads the supply bound. Never rejects. */
  getBounds: (refresh?: boolean) => Promise<LegDecryptBounds>;
} {
  const { polkadotApi, genesisHash } = usePolymesh();
  const { selectedKey } = useConfidentialKey();
  const account = selectedKey?.publicKey ?? null;
  const encryptionKey = selectedKey?.encryptionPublicKey ?? null;

  // A string snapshot: `useSyncExternalStore` compares snapshots by identity.
  const read = () =>
    genesisHash && account
      ? JSON.stringify(loadMaxAmountSetting(genesisHash, account))
      : JSON.stringify(DEFAULT_MAX_AMOUNT_SETTING);
  const snapshot = useSyncExternalStore(subscribeMaxAmountSettings, read, read);
  const setting = useMemo(
    () => JSON.parse(snapshot) as MaxAmountSetting,
    [snapshot],
  );

  const setSetting = useCallback(
    (next: MaxAmountSetting) => {
      if (!genesisHash || !account) return;
      saveMaxAmountSetting(genesisHash, account, next);
    },
    [genesisHash, account],
  );

  const getBounds = useCallback(
    async (refresh = false): Promise<LegDecryptBounds> => {
      if (!polkadotApi || !genesisHash || !account || !encryptionKey) {
        return { maxAmount: FALLBACK_DECRYPT_MAX_AMOUNT };
      }
      const keys = {
        accountPublicKey: account,
        encryptionPublicKey: encryptionKey,
      };
      return resolveKeyHolderBounds(polkadotApi, keys, setting, () =>
        cachedSupplyBound(
          polkadotApi,
          ownerKey(genesisHash, account),
          keys,
          refresh,
        ),
      );
    },
    [polkadotApi, genesisHash, account, encryptionKey, setting],
  );

  return { setting, setSetting, getBounds };
}
