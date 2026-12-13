/**
 * The guided demo's setup plan: chain facts and the demo record in, the actions still needed
 * out. Pure and tested. Every step reads first and acts only if needed, so a second run plans
 * nothing, and a run after a failure resumes where the chain and the record say.
 */

import type {
  RoleClaimStatus,
  RoleKind,
  RoleRequirements,
} from '@/services/confidential/roleClaims';
import type { DemoRole } from '../devSigner';
import { DEMO_ROLES } from '../devSigner';

/** The claim each actor needs (the investors need none). */
export const ROLE_OF_ACTOR: Readonly<Partial<Record<DemoRole, RoleKind>>> = {
  issuer: 'AssetCreator',
  auditor: 'Auditor',
  mediator: 'Mediator',
};

/** The actors that hold a balance of the demo asset. */
export const HOLDERS: readonly DemoRole[] = [
  'issuer',
  'investorA',
  'investorB',
];

export interface ActorFacts {
  address: string;
  /** The signing account's identity, or null. */
  did: string | null;
  /** The confidential key is stored in this browser. */
  keyStored: boolean;
  accountPublicKey: string;
  /** The identity the confidential account is registered to on chain, or null. */
  accountDid: string | null;
  /** The status of the actor's role claim (`ROLE_OF_ACTOR`); null without an identity. */
  claim: RoleClaimStatus | null;
}

export interface DemoFacts {
  /** The record's anchor block still has its hash: null when there is no anchor. */
  anchorValid: boolean | null;
  /** Alice can sign here (the browser demo); false in the chain test. */
  aliceAvailable: boolean;
  aliceDid: string | null;
  requirements: RoleRequirements;
  actors: Record<DemoRole, ActorFacts>;
  /** The record's asset, as the chain has it; null when the record has none. */
  asset: {
    id: number;
    exists: boolean;
    ownerDid: string | null;
  } | null;
  /** Per holder, for the record's asset. */
  holders: Partial<
    Record<DemoRole, { stateSaved: boolean; registeredOnChain: boolean }>
  >;
  done: readonly string[];
}

export type SetupStep = 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6' | 'S7' | 'S8';

export const SETUP_STEPS: readonly SetupStep[] = [
  'S1',
  'S2',
  'S3',
  'S4',
  'S5',
  'S6',
  'S7',
  'S8',
];

/** A claim to grant: built from the claim the chain requires (its SCALE hex). */
export interface Grant {
  actor: DemoRole;
  role: RoleKind;
  did: string;
  claimHex: string;
}

export type StopReason =
  | 'no-alice-signer'
  | 'claim-unavailable'
  | 'keys-under-other-identity';

export type SetupAction =
  | { step: 'reset'; kind: 'reset-local' }
  | { step: 'S1'; kind: 'onboard'; actors: DemoRole[] }
  | { step: 'S2'; kind: 'grant'; grants: Grant[] }
  | { step: 'S3'; kind: 'add-keys'; actors: DemoRole[] }
  | { step: 'S4'; kind: 'register-accounts'; actors: DemoRole[] }
  | { step: 'S5'; kind: 'create-asset' }
  | { step: 'S6'; kind: 'register-asset'; actors: DemoRole[]; assetId: number }
  | { step: 'S7'; kind: 'mint'; assetId: number }
  | { step: 'S8'; kind: 'issue'; assetId: number }
  | {
      step: SetupStep;
      kind: 'stop';
      reason: StopReason;
      actor?: DemoRole;
      role?: RoleKind;
    };

/** What the chain's role requirements mean for the demo, per role. */
export type RoleLine =
  | { role: RoleKind; kind: 'not-required' }
  | { role: RoleKind; kind: 'held'; actor: DemoRole }
  | { role: RoleKind; kind: 'to-grant'; actor: DemoRole }
  | { role: RoleKind; kind: 'cannot'; actor: DemoRole };

export const mintDone = (assetId: number) => `mint:${assetId}`;
export const issueDone = (assetId: number) => `issue:${assetId}`;

/** Each actor's role line; `[]` with `none-at-all` when no role has a requirement. */
export function roleLines(facts: DemoFacts): {
  noneAtAll: boolean;
  lines: RoleLine[];
} {
  const lines: RoleLine[] = [];
  let noneAtAll = true;
  for (const actor of DEMO_ROLES) {
    const role = ROLE_OF_ACTOR[actor];
    if (!role) continue;
    const req = facts.requirements[role];
    if (!req) {
      lines.push({ role, kind: 'not-required' });
      continue;
    }
    noneAtAll = false;
    const status = facts.actors[actor].claim;
    if (status?.status === 'held') {
      lines.push({ role, kind: 'held', actor });
    } else if (
      status?.status === 'blocked' ||
      facts.aliceDid === null ||
      !req.trustedIssuers.includes(facts.aliceDid)
    ) {
      lines.push({ role, kind: 'cannot', actor });
    } else {
      lines.push({ role, kind: 'to-grant', actor });
    }
  }
  return { noneAtAll, lines };
}

/** The setup actions still needed, in order. A `stop` ends the list. */
export function planSetup(facts: DemoFacts): SetupAction[] {
  if (facts.anchorValid === false)
    return [{ step: 'reset', kind: 'reset-local' }];
  const out: SetupAction[] = [];
  const actors = facts.actors;

  // S1: identities.
  const unboarded = DEMO_ROLES.filter((r) => actors[r].did === null);
  if (unboarded.length > 0) {
    if (!facts.aliceAvailable) {
      return [...out, { step: 'S1', kind: 'stop', reason: 'no-alice-signer' }];
    }
    out.push({ step: 'S1', kind: 'onboard', actors: unboarded });
    // The rest needs the identities: planned again once they exist.
    return out;
  }

  // S2: role claims, built from what the chain requires.
  const grants: Grant[] = [];
  for (const line of roleLines(facts).lines) {
    if (line.kind === 'cannot') {
      return [
        ...out,
        {
          step: 'S2',
          kind: 'stop',
          reason: 'claim-unavailable',
          actor: line.actor,
          role: line.role,
        },
      ];
    }
    if (line.kind === 'to-grant') {
      if (!facts.aliceAvailable) {
        return [
          ...out,
          {
            step: 'S2',
            kind: 'stop',
            reason: 'no-alice-signer',
            actor: line.actor,
            role: line.role,
          },
        ];
      }
      grants.push({
        actor: line.actor,
        role: line.role,
        did: actors[line.actor].did!,
        claimHex: facts.requirements[line.role]!.claim.encoded,
      });
    }
  }
  if (grants.length > 0) out.push({ step: 'S2', kind: 'grant', grants });

  // S3: keys in this browser.
  const missingKeys = DEMO_ROLES.filter((r) => !actors[r].keyStored);
  if (missingKeys.length > 0) {
    out.push({ step: 'S3', kind: 'add-keys', actors: missingKeys });
  }

  // S4: confidential accounts.
  for (const r of DEMO_ROLES) {
    const a = actors[r];
    if (a.accountDid !== null && a.accountDid !== a.did) {
      return [
        ...out,
        {
          step: 'S4',
          kind: 'stop',
          reason: 'keys-under-other-identity',
          actor: r,
        },
      ];
    }
  }
  const unregistered = DEMO_ROLES.filter((r) => actors[r].accountDid === null);
  if (unregistered.length > 0) {
    out.push({ step: 'S4', kind: 'register-accounts', actors: unregistered });
  }

  // S5: the asset. Kept while it exists, is the issuer's, and no holder is registered on
  // chain without its state here (a state this device lost can't be used).
  const asset = facts.asset;
  const lost = HOLDERS.some((r) => {
    const h = facts.holders[r];
    return h?.registeredOnChain === true && !h.stateSaved;
  });
  const usable =
    asset !== null &&
    asset.exists &&
    asset.ownerDid === actors.issuer.did &&
    !lost;
  if (!usable) {
    out.push({ step: 'S5', kind: 'create-asset' });
    // S6–S8 follow for the new asset, planned once it exists.
    return out;
  }

  // S6: holders' registrations.
  const unregisteredHolders = HOLDERS.filter(
    (r) => !facts.holders[r]?.stateSaved,
  );
  if (unregisteredHolders.length > 0) {
    out.push({
      step: 'S6',
      kind: 'register-asset',
      actors: unregisteredHolders,
      assetId: asset.id,
    });
  }
  if (!facts.done.includes(mintDone(asset.id))) {
    out.push({ step: 'S7', kind: 'mint', assetId: asset.id });
  }
  if (!facts.done.includes(issueDone(asset.id))) {
    out.push({ step: 'S8', kind: 'issue', assetId: asset.id });
  }
  return out;
}

/** True when the plan sends anything signed by Alice. */
export function usesAlice(actions: readonly SetupAction[]): boolean {
  return actions.some((a) => a.kind === 'onboard' || a.kind === 'grant');
}
