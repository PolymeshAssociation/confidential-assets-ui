/**
 * Who owes which proof in an instant settlement, and whether one is possible (pure: no chain,
 * no storage, no WASM). Used by the service (`executeInstantSettlement`), with what it can see
 * without storage, and by the transfer forms, to offer "Settle instantly".
 *
 * Rules (each blocker below names one):
 * - E1 a wallet account is selected to sign: every proof is built for it (`noSigner`).
 * - E2 every leg's sender and receiver key, and every mediator key of the leg's asset, is a
 *   usable key stored here (`keyNotLocal`, `mediatorsUnknown` while the mediators load).
 *   Auditors affirm nothing and need no key.
 * - E3 each sender and receiver has a saved state for the leg's asset that can be spent now:
 *   status `ok`, a leaf index, no action holding it (`stateNotUsable`).
 * - E4 no `(account, asset)` state fills more than one sender/receiver slot: one transaction can
 *   spend a state once, as each proof spends its state's nullifier (`stateUsedTwice`). A
 *   self-transfer leg, or A→B and B→C of one asset, is not eligible.
 * - E5 each sender's balance covers its leg's amount; `0` is a valid amount
 *   (`insufficientBalance`).
 * - E6 no asset is frozen, and the legs fit `maxSettlementLegs` (`assetFrozen`, `tooManyLegs`).
 *   The chain's `AssetIsFrozen` is only for legs that reveal their asset, which this app never
 *   builds: for its legs the library refuses to build a proof on a frozen asset leaf, and a
 *   proof that claims the asset is not frozen, on a root after the freeze, is `InvalidProof`.
 *
 * Keys are compared as `normalizeHexKey` writes them. The selected confidential key plays no
 * part: a bundle between other stored keys is eligible, and the signing account need not own
 * any of them.
 */

import type { AccountStateStatus } from '@/types/asset';
import type { PartyRole } from '@/types/roles';
import { normalizeHexKey } from '@/utils/hex';

export interface PlanLeg {
  /** Asset ID (decimal string). */
  assetId: string;
  amount: bigint;
  senderAccountKey: string;
  receiverAccountKey: string;
  /** The asset's mediator account keys; undefined while not loaded. */
  mediatorAccountKeys: string[] | undefined;
  frozen?: boolean;
}

/** What the plan needs to know of a party's saved state. */
export interface PlanState {
  status: AccountStateStatus;
  balance?: bigint;
  hasLeaf: boolean;
  /** An action holds this state now (`isStateLocked`). */
  locked: boolean;
}

export interface PlanInput {
  legs: readonly PlanLeg[];
  /** Usable (v2) keys stored in this browser. */
  localKeys: readonly { name: string; accountPublicKey: string }[];
  /**
   * A sender's or receiver's saved state, or undefined when there is none. Leave the function
   * out to skip E3 and E5 (the service checks the states itself, under their locks).
   */
  stateOf?: (
    accountPublicKey: string,
    assetId: string,
  ) => PlanState | undefined;
  signerAddress: string | null | undefined;
  maxLegs?: number;
}

export type InstantBlocker =
  | { reason: 'noLegs' }
  | { reason: 'noSigner' }
  | { reason: 'mediatorsUnknown'; legId: number }
  | {
      reason: 'keyNotLocal';
      legId: number;
      role: PartyRole | 'mediator';
      accountPublicKey: string;
    }
  | {
      reason: 'stateNotUsable';
      legId: number;
      role: PartyRole;
      accountPublicKey: string;
      status: AccountStateStatus | 'locked' | 'noLeaf';
    }
  | {
      reason: 'stateUsedTwice';
      accountPublicKey: string;
      assetId: string;
      legIds: number[];
    }
  | { reason: 'insufficientBalance'; legId: number }
  | { reason: 'assetFrozen'; legId: number }
  | { reason: 'tooManyLegs' };

export interface InstantPlanKey {
  /** `normalizeHexKey` form. */
  accountPublicKey: string;
  name?: string;
  /** The states this key spends: one per sender or receiver slot. */
  states: { legId: number; role: PartyRole; assetId: string }[];
  /** The legs this key mediates. */
  mediates: number[];
}

export interface InstantPlan {
  /** One entry per distinct key, in order of first appearance. */
  keys: InstantPlanKey[];
}

export type InstantPlanResult =
  | { ok: true; plan: InstantPlan }
  | {
      ok: false;
      blockers: InstantBlocker[];
      /**
       * Every sender and receiver key is stored here (the user plainly holds both sides), and
       * something else blocks. The form gives a reason only then.
       */
      nearMiss: boolean;
    };

/** Works out the plan of an instant settlement of `input.legs`, or why there can't be one. */
export function planInstantSettlement(input: PlanInput): InstantPlanResult {
  const { legs, localKeys, stateOf, signerAddress, maxLegs } = input;
  if (legs.length === 0) {
    return { ok: false, blockers: [{ reason: 'noLegs' }], nearMiss: false };
  }
  const names = new Map<string, string>();
  for (const k of localKeys) {
    names.set(normalizeHexKey(k.accountPublicKey), k.name);
  }
  const isLocal = (key: string) => names.has(normalizeHexKey(key));

  // Blockers by rule, so that they come out in the order E1, E2, E3, E4, E5, E6.
  const e1: InstantBlocker[] = [];
  const e2: InstantBlocker[] = [];
  const e3: InstantBlocker[] = [];
  const e4: InstantBlocker[] = [];
  const e5: InstantBlocker[] = [];
  const e6: InstantBlocker[] = [];

  if (!signerAddress) e1.push({ reason: 'noSigner' });

  const keys: InstantPlanKey[] = [];
  const keyEntry = (accountPublicKey: string): InstantPlanKey => {
    const key = normalizeHexKey(accountPublicKey);
    let entry = keys.find((k) => k.accountPublicKey === key);
    if (!entry) {
      const name = names.get(key);
      entry = {
        accountPublicKey: key,
        ...(name !== undefined ? { name } : {}),
        states: [],
        mediates: [],
      };
      keys.push(entry);
    }
    return entry;
  };

  /** Sender/receiver slots per `(account, asset)` state. */
  const slots = new Map<
    string,
    { accountPublicKey: string; assetId: string; legIds: number[] }
  >();
  let partiesLocal = true;

  legs.forEach((leg, legId) => {
    for (const role of ['sender', 'receiver'] as const) {
      const account =
        role === 'sender' ? leg.senderAccountKey : leg.receiverAccountKey;
      const key = normalizeHexKey(account);
      keyEntry(key).states.push({ legId, role, assetId: leg.assetId });
      const slotKey = `${key}:${leg.assetId}`;
      const slot = slots.get(slotKey) ?? {
        accountPublicKey: key,
        assetId: leg.assetId,
        legIds: [],
      };
      slot.legIds.push(legId);
      slots.set(slotKey, slot);

      if (!isLocal(key)) {
        partiesLocal = false;
        e2.push({
          reason: 'keyNotLocal',
          legId,
          role,
          accountPublicKey: key,
        });
        continue;
      }
      if (!stateOf) continue;
      const state = stateOf(key, leg.assetId);
      const status: AccountStateStatus | 'locked' | 'noLeaf' | undefined =
        !state
          ? 'missing'
          : state.locked
            ? 'locked'
            : state.status !== 'ok'
              ? state.status
              : !state.hasLeaf
                ? 'noLeaf'
                : undefined;
      if (status !== undefined) {
        e3.push({
          reason: 'stateNotUsable',
          legId,
          role,
          accountPublicKey: key,
          status,
        });
      } else if (
        role === 'sender' &&
        state?.balance !== undefined &&
        state.balance < leg.amount
      ) {
        e5.push({ reason: 'insufficientBalance', legId });
      }
    }
    if (leg.mediatorAccountKeys === undefined) {
      e2.push({ reason: 'mediatorsUnknown', legId });
    } else {
      for (const mediator of leg.mediatorAccountKeys) {
        const key = normalizeHexKey(mediator);
        const entry = keyEntry(key);
        if (!entry.mediates.includes(legId)) entry.mediates.push(legId);
        if (!isLocal(key)) {
          e2.push({
            reason: 'keyNotLocal',
            legId,
            role: 'mediator',
            accountPublicKey: key,
          });
        }
      }
    }
    if (leg.frozen) e6.push({ reason: 'assetFrozen', legId });
  });

  for (const slot of slots.values()) {
    if (slot.legIds.length > 1) e4.push({ reason: 'stateUsedTwice', ...slot });
  }
  if (maxLegs !== undefined && legs.length > maxLegs) {
    e6.push({ reason: 'tooManyLegs' });
  }

  const blockers = [...e1, ...e2, ...e3, ...e4, ...e5, ...e6];
  if (blockers.length > 0) {
    return { ok: false, blockers, nearMiss: partiesLocal };
  }
  return { ok: true, plan: { keys } };
}
