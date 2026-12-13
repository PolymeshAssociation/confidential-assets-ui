import type {
  RoleKind,
  RoleRequirement,
} from '@/services/confidential/roleClaims';
import { describe, expect, it } from 'vitest';
import type { DemoRole } from '../../devSigner';
import { DEMO_ROLES } from '../../devSigner';
import type { ActorFacts, DemoFacts } from '../plan';
import { issueDone, mintDone, planSetup, roleLines, usesAlice } from '../plan';

const ALICE = `0x${'a1'.repeat(32)}`;
const didOf = (r: DemoRole) =>
  `0x${(DEMO_ROLES.indexOf(r) + 1).toString().repeat(64)}`;

const requirement = (role: RoleKind, issuers = [ALICE]): RoleRequirement => ({
  role,
  specRole: role,
  claim: { type: 'Custom', customTypeId: 1, scope: null, encoded: `0x${role}` },
  trustedIssuers: issuers,
});

function actor(r: DemoRole, over: Partial<ActorFacts> = {}): ActorFacts {
  return {
    address: `addr-${r}`,
    did: didOf(r),
    keyStored: true,
    accountPublicKey: `0xpk-${r}`,
    accountDid: didOf(r),
    claim: { status: 'held', issuer: ALICE, expiresAt: null },
    ...over,
  };
}

/** A chain where setup has finished. */
function finished(): DemoFacts {
  return {
    anchorValid: true,
    aliceAvailable: true,
    aliceDid: ALICE,
    requirements: {
      AssetCreator: requirement('AssetCreator'),
      Auditor: requirement('Auditor'),
      Mediator: requirement('Mediator'),
    },
    actors: Object.fromEntries(
      DEMO_ROLES.map((r) => [r, actor(r)]),
    ) as DemoFacts['actors'],
    asset: { id: 7, exists: true, ownerDid: didOf('issuer') },
    holders: {
      issuer: { stateSaved: true, registeredOnChain: true },
      investorA: { stateSaved: true, registeredOnChain: true },
      investorB: { stateSaved: true, registeredOnChain: true },
    },
    done: [mintDone(7), issueDone(7)],
  };
}

function fresh(): DemoFacts {
  const f = finished();
  return {
    ...f,
    anchorValid: null,
    actors: Object.fromEntries(
      DEMO_ROLES.map((r) => [
        r,
        actor(r, {
          did: null,
          keyStored: false,
          accountDid: null,
          claim: null,
        }),
      ]),
    ) as DemoFacts['actors'],
    asset: null,
    holders: {},
    done: [],
  };
}

describe('planSetup', () => {
  it('plans nothing once setup has finished', () => {
    expect(planSetup(finished())).toEqual([]);
  });

  it('resets the local data first when the anchor block is gone', () => {
    expect(planSetup({ ...finished(), anchorValid: false })).toEqual([
      { step: 'reset', kind: 'reset-local' },
    ]);
  });

  it('onboards every actor without an identity, then stops planning', () => {
    expect(planSetup(fresh())).toEqual([
      { step: 'S1', kind: 'onboard', actors: [...DEMO_ROLES] },
    ]);
  });

  it('stops at S1 when Alice is not available', () => {
    expect(planSetup({ ...fresh(), aliceAvailable: false })).toEqual([
      { step: 'S1', kind: 'stop', reason: 'no-alice-signer' },
    ]);
  });

  it('grants only the missing claims, built from the encoded requirement', () => {
    const f = finished();
    f.actors.auditor = actor('auditor', { claim: { status: 'missing' } });
    f.actors.mediator = actor('mediator', {
      claim: { status: 'expired', issuer: ALICE, expiredAt: 1 },
    });
    const plan = planSetup(f);
    expect(plan).toEqual([
      {
        step: 'S2',
        kind: 'grant',
        grants: [
          {
            actor: 'auditor',
            role: 'Auditor',
            did: didOf('auditor'),
            claimHex: '0xAuditor',
          },
          {
            actor: 'mediator',
            role: 'Mediator',
            did: didOf('mediator'),
            claimHex: '0xMediator',
          },
        ],
      },
    ]);
    expect(usesAlice(plan)).toBe(true);
  });

  it('grants nothing for a role with no requirement', () => {
    const f = finished();
    f.requirements.Auditor = null;
    f.actors.auditor = actor('auditor', { claim: { status: 'notRequired' } });
    expect(planSetup(f)).toEqual([]);
    expect(roleLines(f).lines).toContainEqual({
      role: 'Auditor',
      kind: 'not-required',
    });
  });

  it('says no role is required when none is', () => {
    const f = finished();
    f.requirements = { AssetCreator: null, Auditor: null, Mediator: null };
    expect(roleLines(f).noneAtAll).toBe(true);
  });

  it('stops when Alice is not a trusted issuer of a missing claim', () => {
    const f = finished();
    f.requirements.Mediator = requirement('Mediator', [`0x${'bb'.repeat(32)}`]);
    f.actors.mediator = actor('mediator', { claim: { status: 'missing' } });
    expect(planSetup(f)).toEqual([
      {
        step: 'S2',
        kind: 'stop',
        reason: 'claim-unavailable',
        actor: 'mediator',
        role: 'Mediator',
      },
    ]);
  });

  it('stops when a role is blocked for everyone', () => {
    const f = finished();
    f.requirements.AssetCreator = requirement('AssetCreator', []);
    f.actors.issuer = actor('issuer', { claim: { status: 'blocked' } });
    expect(planSetup(f)[0]).toMatchObject({
      kind: 'stop',
      reason: 'claim-unavailable',
    });
  });

  it('stops at S2 without Alice when a claim is missing', () => {
    const f = { ...finished(), aliceAvailable: false };
    f.actors.issuer = actor('issuer', { claim: { status: 'missing' } });
    expect(planSetup(f)[0]).toMatchObject({
      step: 'S2',
      reason: 'no-alice-signer',
    });
  });

  it('adds missing keys and registers missing accounts', () => {
    const f = finished();
    f.actors.investorB = actor('investorB', {
      keyStored: false,
      accountDid: null,
    });
    expect(planSetup(f)).toEqual([
      { step: 'S3', kind: 'add-keys', actors: ['investorB'] },
      { step: 'S4', kind: 'register-accounts', actors: ['investorB'] },
    ]);
  });

  it('stops when a key is registered under another identity', () => {
    const f = finished();
    f.actors.investorA = actor('investorA', {
      accountDid: `0x${'cc'.repeat(32)}`,
    });
    expect(planSetup(f)).toEqual([
      {
        step: 'S4',
        kind: 'stop',
        reason: 'keys-under-other-identity',
        actor: 'investorA',
      },
    ]);
  });

  it('creates the asset when the record has none, then stops planning', () => {
    const f = { ...finished(), asset: null, holders: {}, done: [] };
    expect(planSetup(f)).toEqual([{ step: 'S5', kind: 'create-asset' }]);
  });

  it.each([
    ['is gone', { id: 7, exists: false, ownerDid: null }],
    [
      'belongs to someone else',
      { id: 7, exists: true, ownerDid: `0x${'dd'.repeat(32)}` },
    ],
  ])('creates a new asset when the recorded one %s', (_why, asset) => {
    expect(planSetup({ ...finished(), asset })).toEqual([
      { step: 'S5', kind: 'create-asset' },
    ]);
  });

  it('creates a new asset when a holder is registered on chain without its state here', () => {
    const f = finished();
    f.holders.investorA = { stateSaved: false, registeredOnChain: true };
    expect(planSetup(f)).toEqual([{ step: 'S5', kind: 'create-asset' }]);
  });

  it('registers, mints and issues what is missing for the asset', () => {
    const f = { ...finished(), done: [mintDone(7)] };
    f.holders.investorB = { stateSaved: false, registeredOnChain: false };
    const plan = planSetup(f);
    expect(plan).toEqual([
      { step: 'S6', kind: 'register-asset', actors: ['investorB'], assetId: 7 },
      { step: 'S8', kind: 'issue', assetId: 7 },
    ]);
    expect(usesAlice(plan)).toBe(false);
  });

  it('does not count steps done for another asset', () => {
    const f = { ...finished(), done: [mintDone(6), issueDone(6)] };
    expect(planSetup(f).map((a) => a.step)).toEqual(['S7', 'S8']);
  });
});
