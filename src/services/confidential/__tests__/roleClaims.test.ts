import { hex32 } from '@/test/hex';
import { polymeshRegistry } from '@/test/polymeshRegistry';
import type { ApiPromise } from '@polkadot/api';
import type {
  PolymeshPrimitivesIdentityClaimClaim,
  PolymeshPrimitivesIdentityClaimClaimType,
} from '@polkadot/types/lookup';
import { describe, expect, it, vi } from 'vitest';
import type {
  FoundClaim,
  RequiredClaimView,
  RoleKind,
  RoleRequirement,
} from '../roleClaims';
import {
  claimLookupKeys,
  claimView,
  decideRoleClaim,
  effectiveRequirements,
  isGated,
  queryAssetRoleClaims,
  queryIdentityRoleClaims,
  queryRoleRequirements,
  refuses,
} from '../roleClaims';

const registry = polymeshRegistry();
const claimOf = (value: unknown) =>
  registry.createType(
    'PolymeshPrimitivesIdentityClaimClaim',
    value,
  ) as unknown as PolymeshPrimitivesIdentityClaimClaim;

const ALICE = `0x01${'00'.repeat(31)}`;
const BOB = hex32('0b');
const DID_A = hex32('a1');
const DID_B = hex32('b2');
const NOW = 1_800_000_000_000;

const view: RequiredClaimView = {
  type: 'KnowYourCustomer',
  scope: { kind: 'Custom', value: '0x00', text: 'DART:Auditor' },
  encoded: '0x00',
};
const requirement = (issuers: string[] = [ALICE]): RoleRequirement => ({
  role: 'Auditor',
  specRole: 'Auditor',
  claim: view,
  trustedIssuers: issuers,
});
const found = (f: Partial<FoundClaim> = {}): FoundClaim => ({
  issuer: ALICE,
  expiry: null,
  equalsRequired: true,
  ...f,
});

describe('effectiveRequirements', () => {
  const entry = (text: string) => ({
    claim: { ...view, scope: { kind: 'Custom' as const, value: '0x', text } },
    trustedIssuers: [ALICE],
  });

  it('a mediator with no entry takes the auditor’s, marked specRole Auditor', () => {
    const req = effectiveRequirements({ Auditor: entry('A') });
    expect(req.Mediator).toMatchObject({
      role: 'Mediator',
      specRole: 'Auditor',
      claim: { scope: { text: 'A' } },
    });
  });

  it('a mediator with its own entry keeps it', () => {
    const req = effectiveRequirements({
      Auditor: entry('A'),
      Mediator: entry('M'),
    });
    expect(req.Mediator).toMatchObject({
      specRole: 'Mediator',
      claim: { scope: { text: 'M' } },
    });
  });

  it('no entries gives three nulls, and isGated is false', () => {
    const req = effectiveRequirements({});
    expect(req).toEqual({ AssetCreator: null, Auditor: null, Mediator: null });
    expect(isGated(req)).toBe(false);
    expect(isGated(effectiveRequirements({ Auditor: entry('A') }))).toBe(true);
  });

  it('an asset creator never falls back', () => {
    const req = effectiveRequirements({ Auditor: entry('A') });
    expect(req.AssetCreator).toBeNull();
  });
});

describe('decideRoleClaim', () => {
  it('notRequired without a requirement', () => {
    expect(decideRoleClaim(null, [found()], NOW)).toEqual({
      status: 'notRequired',
    });
  });

  it('blocked for an entry with no issuers, whatever was found', () => {
    expect(decideRoleClaim(requirement([]), [found()], NOW)).toEqual({
      status: 'blocked',
    });
  });

  it('held for a live equal claim; prefers no expiry, then the latest', () => {
    const req = requirement([ALICE, BOB]);
    expect(
      decideRoleClaim(
        req,
        [found({ expiry: NOW + 5 }), found({ issuer: BOB, expiry: null })],
        NOW,
      ),
    ).toEqual({ status: 'held', issuer: BOB, expiresAt: null });
    expect(
      decideRoleClaim(
        req,
        [found({ expiry: NOW + 5 }), found({ issuer: BOB, expiry: NOW + 9 })],
        NOW,
      ),
    ).toEqual({ status: 'held', issuer: BOB, expiresAt: NOW + 9 });
  });

  it('expiry equal to the chain time is expired', () => {
    expect(
      decideRoleClaim(requirement(), [found({ expiry: NOW })], NOW),
    ).toEqual({ status: 'expired', issuer: ALICE, expiredAt: NOW });
  });

  it('expired when the only equal claim has lapsed, with its date', () => {
    expect(
      decideRoleClaim(requirement(), [found({ expiry: NOW - 1000 })], NOW),
    ).toEqual({ status: 'expired', issuer: ALICE, expiredAt: NOW - 1000 });
  });

  it('missing for no claim, and for a claim of the same type and scope with another value', () => {
    expect(decideRoleClaim(requirement(), [], NOW)).toEqual({
      status: 'missing',
    });
    expect(
      decideRoleClaim(requirement(), [found({ equalsRequired: false })], NOW),
    ).toEqual({ status: 'missing' });
  });

  it('a live claim from the second issuer is enough', () => {
    expect(
      decideRoleClaim(requirement([ALICE, BOB]), [found({ issuer: BOB })], NOW),
    ).toEqual({ status: 'held', issuer: BOB, expiresAt: null });
  });
});

describe('refuses', () => {
  it('blocked, expired and missing; not held or notRequired', () => {
    expect(refuses({ status: 'blocked' })).toBe(true);
    expect(refuses({ status: 'missing' })).toBe(true);
    expect(refuses({ status: 'expired', issuer: ALICE, expiredAt: 1 })).toBe(
      true,
    );
    expect(refuses({ status: 'held', issuer: ALICE, expiresAt: null })).toBe(
      false,
    );
    expect(refuses({ status: 'notRequired' })).toBe(false);
  });
});

describe('claimLookupKeys and claimView', () => {
  const identityScope = { Identity: hex32('22') };
  const assetScope = { Asset: `0x${'33'.repeat(16)}` };
  const textScope = { Custom: 'DART:Auditor' };

  /** The storage keys as the registry encodes them. */
  const keys = (claim: PolymeshPrimitivesIdentityClaimClaim) => {
    const { claimType, scope } = claimLookupKeys(claim);
    const type = registry.createType(
      'PolymeshPrimitivesIdentityClaimClaimType',
      claimType,
    ) as unknown as PolymeshPrimitivesIdentityClaimClaimType;
    return {
      claimType: type.isCustom
        ? `Custom(${type.asCustom.toNumber()})`
        : type.type,
      scope: registry
        .createType('Option<PolymeshPrimitivesIdentityClaimScope>', scope)
        .toJSON(),
    };
  };

  it('builds the claim type and scope keys for each of the ten claim variants', () => {
    const scopeJson = registry
      .createType('PolymeshPrimitivesIdentityClaimScope', identityScope)
      .toJSON();
    for (const variant of [
      'Accredited',
      'Affiliate',
      'BuyLockup',
      'SellLockup',
      'KnowYourCustomer',
      'Exempted',
      'Blocked',
    ]) {
      expect(keys(claimOf({ [variant]: identityScope }))).toEqual({
        claimType: variant,
        scope: scopeJson,
      });
    }
    expect(keys(claimOf({ CustomerDueDiligence: hex32('44') }))).toEqual({
      claimType: 'CustomerDueDiligence',
      scope: null,
    });
    expect(keys(claimOf({ Jurisdiction: ['Ch', identityScope] }))).toEqual({
      claimType: 'Jurisdiction',
      scope: scopeJson,
    });
    expect(keys(claimOf({ Custom: [7, null] }))).toEqual({
      claimType: 'Custom(7)',
      scope: null,
    });
    expect(keys(claimOf({ Custom: [7, identityScope] }))).toEqual({
      claimType: 'Custom(7)',
      scope: scopeJson,
    });
  });

  it('shows a custom scope’s printable text, and only then', () => {
    const kyc = claimOf({ KnowYourCustomer: textScope });
    expect(claimView(kyc)).toEqual({
      type: 'KnowYourCustomer',
      scope: {
        kind: 'Custom',
        value: '0x444152543a41756469746f72',
        text: 'DART:Auditor',
      },
      encoded: kyc.toHex(),
    });
    const binary = claimView(
      claimOf({ KnowYourCustomer: { Custom: '0x0001ff' } }),
    );
    expect(binary.scope).toEqual({ kind: 'Custom', value: '0x0001ff' });
  });

  it('views identity and asset scopes, a jurisdiction and a custom claim type', () => {
    expect(claimView(claimOf({ Affiliate: identityScope })).scope).toEqual({
      kind: 'Identity',
      value: hex32('22'),
    });
    expect(claimView(claimOf({ Exempted: assetScope })).scope).toEqual({
      kind: 'Asset',
      value: assetScope.Asset,
    });
    expect(
      claimView(claimOf({ Jurisdiction: ['Ch', identityScope] })),
    ).toMatchObject({ type: 'Jurisdiction', jurisdiction: 'CH' });
    expect(claimView(claimOf({ Custom: [7, null] }))).toMatchObject({
      type: 'Custom',
      customTypeId: 7,
      scope: null,
    });
    expect(
      claimView(claimOf({ CustomerDueDiligence: hex32('44') })).scope,
    ).toBeNull();
  });
});

// A fake api answering from plain tables with real codecs. `identity.claims` matches on the
// encoded storage keys, so a wrong claim type or scope finds nothing.

interface StoredClaim {
  target: string;
  issuer: string;
  claim: unknown;
  expiry?: number | null;
}

function fakeApi(chain: {
  entries?: Partial<Record<RoleKind, { claim: unknown; issuers: string[] }>>;
  now?: number;
  claims?: StoredClaim[];
  encryptionKeyDid?: Record<string, string>;
  encryptionKeyAccount?: Record<string, string>;
  accountDid?: Record<string, string>;
  failOn?: string;
}) {
  const calls: { section: string; args: unknown[] }[] = [];
  const option = (type: string, value: unknown) =>
    registry.createType(`Option<${type}>`, value ?? null);
  const record = (section: string, args: unknown[]) => {
    calls.push({ section, args });
    if (chain.failOn === section) throw new Error(`${section} failed`);
  };
  const keyHex = (first: unknown, second: unknown) =>
    registry.createType('PalletIdentityClaim1stKey', first).toHex() +
    registry.createType('PalletIdentityClaim2ndKey', second).toHex();
  const at = vi.fn(async () => ({
    query: {
      timestamp: {
        now: async () => {
          record('timestamp.now', []);
          return registry.createType('u64', chain.now ?? NOW);
        },
      },
      confidentialAssets: {
        requiredClaims: async (role: RoleKind) => {
          record('requiredClaims', [role]);
          const entry = chain.entries?.[role];
          return option(
            'PalletConfidentialAssetsRequiredClaim',
            entry && { claim: entry.claim, trustedIssuers: entry.issuers },
          );
        },
        encryptionKeyDid: async (enc: string) => {
          record('encryptionKeyDid', [enc]);
          return option(
            'PolymeshPrimitivesIdentityId',
            chain.encryptionKeyDid?.[enc],
          );
        },
        encryptionKeyAccount: async (enc: string) => {
          record('encryptionKeyAccount', [enc]);
          return option(
            'PolymeshDartBpKeysAccountPublicKey',
            chain.encryptionKeyAccount?.[enc],
          );
        },
        accountDid: async (account: string) => {
          record('accountDid', [account]);
          return option(
            'PolymeshPrimitivesIdentityId',
            chain.accountDid?.[account],
          );
        },
      },
      identity: {
        claims: async (first: unknown, second: unknown) => {
          record('identity.claims', [first, second]);
          const wanted = keyHex(first, second);
          const hit = chain.claims?.find((c) => {
            const { claimType, scope } = claimLookupKeys(claimOf(c.claim));
            return (
              keyHex(
                { target: c.target, claimType },
                { issuer: c.issuer, scope },
              ) === wanted
            );
          });
          return option(
            'PolymeshPrimitivesIdentityClaim',
            hit && {
              claimIssuer: hit.issuer,
              issuanceDate: 1,
              lastUpdateDate: 1,
              expiry: hit.expiry ?? null,
              claim: hit.claim,
            },
          );
        },
      },
    },
  }));
  const api = {
    rpc: {
      chain: {
        getHeader: async () => ({
          hash: registry.createType('Hash', hex32('ee')),
        }),
      },
    },
    at,
  } as unknown as ApiPromise;
  return { api, at, calls };
}

const role = (r: string) => ({ KnowYourCustomer: { Custom: `DART:${r}` } });
const DEV_ENTRIES = {
  AssetCreator: { claim: role('AssetCreator'), issuers: [ALICE] },
  Auditor: { claim: role('Auditor'), issuers: [ALICE] },
  Mediator: { claim: role('Mediator'), issuers: [ALICE] },
};
const ENC_1 = hex32('e1');
const ENC_2 = hex32('e2');
const ENC_3 = hex32('e3');
const ACCT_1 = hex32('c1');

describe('queryRoleRequirements', () => {
  it('reads three entries at one block', async () => {
    const { api, at, calls } = fakeApi({ entries: DEV_ENTRIES });
    const result = await queryRoleRequirements(api);
    expect(at).toHaveBeenCalledTimes(1);
    expect(
      calls.filter((c) => c.section === 'requiredClaims').map((c) => c.args[0]),
    ).toEqual(['AssetCreator', 'Auditor', 'Mediator']);
    expect(result.blockHash).toBe(hex32('ee'));
    expect(result.chainNowMs).toBe(NOW);
    expect(result.requirements.Mediator).toMatchObject({
      specRole: 'Mediator',
      trustedIssuers: [ALICE],
      claim: { type: 'KnowYourCustomer', scope: { text: 'DART:Mediator' } },
    });
  });

  it('rethrows a chain error', async () => {
    const { api } = fakeApi({ entries: DEV_ENTRIES, failOn: 'requiredClaims' });
    await expect(queryRoleRequirements(api)).rejects.toThrow(
      'requiredClaims failed',
    );
  });
});

describe('queryIdentityRoleClaims', () => {
  it('reads each role with the required claim’s keys, and compares the whole claim', async () => {
    const { api } = fakeApi({
      entries: DEV_ENTRIES,
      claims: [
        { target: DID_A, issuer: ALICE, claim: role('AssetCreator') },
        {
          target: DID_A,
          issuer: ALICE,
          claim: role('Auditor'),
          expiry: NOW - 1,
        },
        // Another KYC scope: stored under other keys, so not found for Mediator.
        { target: DID_A, issuer: ALICE, claim: role('Other') },
      ],
    });
    const result = await queryIdentityRoleClaims(api, DID_A);
    expect(result.roles).toEqual({
      AssetCreator: { status: 'held', issuer: ALICE, expiresAt: null },
      Auditor: { status: 'expired', issuer: ALICE, expiredAt: NOW - 1 },
      Mediator: { status: 'missing' },
    });
  });

  it('reads no claim for a role with no requirement', async () => {
    const { api, calls } = fakeApi({});
    const result = await queryIdentityRoleClaims(api, DID_A);
    expect(result.roles.Auditor).toEqual({ status: 'notRequired' });
    expect(calls.some((c) => c.section === 'identity.claims')).toBe(false);
  });
});

describe('queryAssetRoleClaims', () => {
  const chain = {
    entries: DEV_ENTRIES,
    encryptionKeyDid: { [ENC_1]: DID_A, [ENC_2]: DID_A },
    encryptionKeyAccount: { [ENC_1]: ACCT_1 },
    accountDid: { [ACCT_1]: DID_B },
    claims: [
      { target: DID_A, issuer: ALICE, claim: role('Auditor') },
      { target: DID_B, issuer: ALICE, claim: role('AssetCreator') },
    ],
  };

  it('resolves an auditor through encryptionKeyDid and a mediator through encryptionKeyAccount and accountDid', async () => {
    const { api } = fakeApi(chain);
    const result = await queryAssetRoleClaims(api, {
      creatorDid: DID_B,
      auditors: [ENC_1],
      mediators: [ENC_1],
    });
    expect(result.rows).toEqual([
      {
        role: 'AssetCreator',
        did: DID_B,
        status: { status: 'held', issuer: ALICE, expiresAt: null },
      },
      {
        role: 'Auditor',
        encryptionKey: ENC_1,
        did: DID_A,
        status: { status: 'held', issuer: ALICE, expiresAt: null },
      },
      {
        role: 'Mediator',
        encryptionKey: ENC_1,
        did: DID_B,
        status: { status: 'missing' },
      },
    ]);
    expect(result.ok).toBe(false);
  });

  it('gives a null DID row for an unregistered key and leaves ok unaffected by it', async () => {
    const { api } = fakeApi(chain);
    const result = await queryAssetRoleClaims(api, {
      creatorDid: DID_B,
      auditors: [ENC_1, ENC_3],
      mediators: [ENC_3],
    });
    expect(result.rows.slice(2)).toEqual([
      { role: 'Auditor', encryptionKey: ENC_3, did: null },
      { role: 'Mediator', encryptionKey: ENC_3, did: null },
    ]);
    expect(result.ok).toBe(true);
  });

  it('looks up one (role, did) once for two keys of one identity', async () => {
    const { api, calls } = fakeApi(chain);
    await queryAssetRoleClaims(api, {
      auditors: [ENC_1, ENC_2],
      mediators: [],
    });
    expect(calls.filter((c) => c.section === 'identity.claims')).toHaveLength(
      1,
    );
  });

  it('omitting creatorDid gives no AssetCreator row', async () => {
    const { api } = fakeApi(chain);
    const result = await queryAssetRoleClaims(api, {
      auditors: [ENC_1],
      mediators: [],
    });
    expect(result.rows.map((r) => r.role)).toEqual(['Auditor']);
  });

  it('rethrows a chain error', async () => {
    for (const failOn of ['encryptionKeyDid', 'identity.claims']) {
      const { api } = fakeApi({ ...chain, failOn });
      await expect(
        queryAssetRoleClaims(api, { auditors: [ENC_1], mediators: [] }),
      ).rejects.toThrow(`${failOn} failed`);
    }
  });
});
