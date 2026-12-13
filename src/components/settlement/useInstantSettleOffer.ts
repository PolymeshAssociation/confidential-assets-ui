/**
 * Whether a transfer form can offer "Settle instantly": every leg's sender, receiver and
 * mediator key is stored in this browser, and each party's saved state can be spent
 * (`planInstantSettlement`).
 */

import { useAsset } from '@/hooks/useAsset';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useStateLocks } from '@/hooks/useStateLocks';
import { useUnlockedAccount } from '@/hooks/useUnlockedAccount';
import { readStoredState } from '@/services/confidential/helpers';
import type {
  InstantBlocker,
  InstantPlan,
  PlanLeg,
} from '@/services/confidential/settlement';
import { planInstantSettlement } from '@/services/confidential/settlement';
import { getAccountAssetState } from '@/services/storage/assetStorage';
import { normalizeHexKey } from '@/utils/hex';
import { shortenHex } from '@/utils/shortenHex';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { NameOf } from './instantSettleCopy';
import { nearMissMessage, signerLabel } from './instantSettleCopy';

/** A leg as the form has it; incomplete legs make the offer `none`. */
export interface OfferLeg {
  assetId: string;
  /** In the smallest unit; undefined while the amount is not valid. */
  amount: bigint | undefined;
  senderAccountKey: string | undefined;
  receiverAccountKey: string | undefined;
}

export type InstantOffer =
  | {
      status: 'eligible';
      plan: InstantPlan;
      /** Keys whose password will be asked for, in order (the unlocked one is not). */
      prompts: string[];
      signer: string;
      nameOf: NameOf;
    }
  | { status: 'nearMiss'; message: string; blocker: InstantBlocker }
  | { status: 'none' };

/** The asset facts the plan needs, by asset ID. */
type AssetFacts = Map<string, { mediators: string[]; frozen: boolean }>;

export function useInstantSettleOffer(legs: OfferLeg[]): InstantOffer {
  const { keys } = useConfidentialKey();
  const { selectedAccount, polkadotApi } = usePolymesh();
  const { getAssetDetails, registeredAssets } = useAsset();
  const isLocked = useStateLocks();
  const unlockedAccount = useUnlockedAccount();

  // Mediators and frozen flag of each asset (cached reads; the provider re-reads on submit).
  const [facts, setFacts] = useState<AssetFacts>(new Map());
  const assetIds = useMemo(
    () => [...new Set(legs.map((l) => l.assetId).filter((id) => id !== ''))],
    [legs],
  );
  const assetIdsKey = assetIds.join(',');
  useEffect(() => {
    let cancelled = false;
    const missing = assetIdsKey.split(',').filter((id) => id && !facts.has(id));
    if (missing.length === 0) return;
    void Promise.all(
      missing.map(async (id) => {
        try {
          const details = await getAssetDetails(id);
          return details
            ? ([
                id,
                { mediators: details.mediators, frozen: details.frozen },
              ] as const)
            : null;
        } catch {
          return null;
        }
      }),
    ).then((found) => {
      if (cancelled) return;
      const loaded = found.filter((f) => f !== null);
      if (loaded.length === 0) return;
      setFacts((prev) => {
        const next = new Map(prev);
        for (const [id, value] of loaded) next.set(id, value);
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [assetIdsKey, facts, getAssetDetails]);

  const maxLegs = useMemo(() => {
    try {
      return polkadotApi?.consts.confidentialAssets.maxSettlementLegs.toNumber();
    } catch {
      return undefined;
    }
  }, [polkadotApi]);

  const nameOf = useCallback<NameOf>(
    (account) =>
      keys.find(
        (k) => normalizeHexKey(k.publicKey) === normalizeHexKey(account),
      )?.alias ?? shortenHex(account),
    [keys],
  );

  return useMemo((): InstantOffer => {
    // Saved states change with the asset rows: read them again then.
    void registeredAssets;
    const complete = legs.every(
      (l) =>
        l.assetId !== '' &&
        l.amount !== undefined &&
        !!l.senderAccountKey &&
        !!l.receiverAccountKey,
    );
    if (legs.length === 0 || !complete) return { status: 'none' };
    const planLegs: PlanLeg[] = legs.map((l) => {
      const f = facts.get(l.assetId);
      return {
        assetId: l.assetId,
        amount: l.amount!,
        senderAccountKey: l.senderAccountKey!,
        receiverAccountKey: l.receiverAccountKey!,
        mediatorAccountKeys: f?.mediators,
        frozen: f?.frozen,
      };
    });
    const result = planInstantSettlement({
      legs: planLegs,
      localKeys: keys.map((k) => ({
        name: k.alias,
        accountPublicKey: k.publicKey,
      })),
      stateOf: (account, assetId) => {
        const record = getAccountAssetState(account, assetId);
        if (!record) return undefined;
        const info = readStoredState(record);
        return {
          status: info.status,
          balance: info.balance,
          hasLeaf: info.leafIndex !== undefined,
          locked: isLocked(account, assetId),
        };
      },
      signerAddress: selectedAccount?.address,
      maxLegs,
    });
    if (result.ok) {
      const unlocked = unlockedAccount
        ? normalizeHexKey(unlockedAccount)
        : null;
      return {
        status: 'eligible',
        plan: result.plan,
        prompts: result.plan.keys
          .filter((k) => k.accountPublicKey !== unlocked)
          .map((k) => nameOf(k.accountPublicKey)),
        signer: signerLabel(selectedAccount),
        nameOf,
      };
    }
    if (!result.nearMiss) return { status: 'none' };
    const blocker = result.blockers[0];
    const message = nearMissMessage(blocker, nameOf, maxLegs);
    return message
      ? { status: 'nearMiss', message, blocker }
      : { status: 'none' };
  }, [
    legs,
    facts,
    keys,
    isLocked,
    selectedAccount,
    maxLegs,
    unlockedAccount,
    nameOf,
    registeredAssets,
  ]);
}
