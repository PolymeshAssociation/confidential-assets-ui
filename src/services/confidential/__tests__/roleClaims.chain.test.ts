// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// Reads the chain's role requirements and the pool identities' role claims with the
// roleClaims service, and checks that the chain refuses a createAsset exactly when the service
// says it would. Skips itself on a chain that sets no requirement.
import type { Slot, SlotRole } from '@/test/chain';
import {
  FEE_EXPIRED_CLAIM,
  SLOT_CLAIMS,
  connectDevChain,
  devAccount,
  getDid,
  newDartKeys,
  registerDartAccount,
  submitterFor,
  takeSlot,
} from '@/test/chain';
import { publicKeysOf } from '@/test/keys';
import type { ApiPromise } from '@polkadot/api';
import type { AccountKeys } from '@polymesh/dart-wasm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { MissingRoleClaimError, createConfidentialAsset } from '../createAsset';
import type { RoleClaimsAt, RoleKind } from '../roleClaims';
import {
  ROLE_KINDS,
  isGated,
  queryAssetRoleClaims,
  queryIdentityRoleClaims,
  queryRoleRequirements,
} from '../roleClaims';

const NOT_GATED = 'this chain sets no required claims';

describe('role claims on the dev chain', () => {
  let api: ApiPromise;
  let slot: Slot;
  let requirements: RoleClaimsAt;
  let aliceDid: string;
  /** Encryption keys of the accounts registered for the auditor and mediator members. */
  let auditorEnc: string;
  let mediatorEnc: string;
  const keys: AccountKeys[] = [];

  beforeAll(async () => {
    api = await connectDevChain();
    requirements = await queryRoleRequirements(api);
    if (!isGated(requirements.requirements)) return;
    slot = await takeSlot();
    // Read only: Alice signs nothing here.
    const did = await getDid(api, (await devAccount('Alice')).address);
    if (!did) throw new Error('Alice has no identity');
    aliceDid = did;
    const register = async (role: SlotRole) => {
      const k = newDartKeys();
      keys.push(k);
      await registerDartAccount(api, slot[role].pair, slot[role].did, k);
      return publicKeysOf(k).encryptionPublicKey;
    };
    auditorEnc = await register('auditor');
    mediatorEnc = await register('mediator');
  }, 240_000);

  afterAll(async () => {
    keys.forEach((k) => k.clear());
    await api?.disconnect();
  });

  it("reads the chain's three role requirements", async (ctx) => {
    if (!isGated(requirements.requirements)) ctx.skip(NOT_GATED);
    for (const role of ROLE_KINDS) {
      const req = requirements.requirements[role];
      expect(req, role).not.toBeNull();
      expect(req?.specRole).toBe(role);
      expect(req?.trustedIssuers).toEqual([aliceDid]);
      expect(req?.claim).toMatchObject({
        type: 'KnowYourCustomer',
        scope: { kind: 'Custom', text: `DART:${role}` },
      });
    }
    const at = await api.at(requirements.blockHash);
    expect(requirements.chainNowMs).toBe(
      (await at.query.timestamp.now()).toNumber(),
    );
  });

  it("reports each pool identity's roles as the pool granted them", async (ctx) => {
    if (!isGated(requirements.requirements)) ctx.skip(NOT_GATED);
    for (const member of ['issuer', 'receiver', 'auditor'] as const) {
      const result = await queryIdentityRoleClaims(api, slot[member].did);
      for (const role of ROLE_KINDS) {
        const granted = (SLOT_CLAIMS[member] as RoleKind[]).includes(role);
        expect(result.roles[role], `${member} ${role}`).toEqual(
          granted
            ? { status: 'held', issuer: aliceDid, expiresAt: null }
            : { status: 'missing' },
        );
      }
    }
    // In particular: an auditor's claim does not make a mediator.
    const auditor = await queryIdentityRoleClaims(api, slot.auditor.did);
    expect(auditor.roles.Mediator).toEqual({ status: 'missing' });
  });

  it('the chain refuses what the check refuses, and accepts what it accepts', async (ctx) => {
    if (!isGated(requirements.requirements)) ctx.skip(NOT_GATED);
    const create = (mediator: string) =>
      createConfidentialAsset({
        name: `role test ${Date.now()}`,
        symbol: 'BFOUR',
        decimals: 0,
        metadata: { assetType: 'Equity' },
        auditors: [],
        mediators: [mediator],
        polkadotApi: api,
        submitTransaction: submitterFor(api, slot.issuer.pair),
      });

    // (a) The auditor member as mediator: the Mediator entry applies, not the Auditor one.
    const refused = await queryAssetRoleClaims(api, {
      creatorDid: slot.issuer.did,
      auditors: [],
      mediators: [auditorEnc],
    });
    expect(refused.ok).toBe(false);
    expect(refused.rows.find((r) => r.role === 'Mediator')?.status).toEqual({
      status: 'missing',
    });
    await expect(create(auditorEnc)).rejects.toBeInstanceOf(
      MissingRoleClaimError,
    );

    // (b) The mediator member: held, and the chain creates the asset.
    const accepted = await queryAssetRoleClaims(api, {
      creatorDid: slot.issuer.did,
      auditors: [],
      mediators: [mediatorEnc],
    });
    expect(accepted.ok).toBe(true);
    await expect(create(mediatorEnc)).resolves.toMatchObject({
      assetId: expect.any(String),
    });

    // (c) An identity with no AssetCreator claim as creator.
    const outsider = await queryAssetRoleClaims(api, {
      creatorDid: slot.fee.did,
      auditors: [],
      mediators: [mediatorEnc],
    });
    expect(outsider.ok).toBe(false);
    expect(outsider.rows[0]).toMatchObject({
      role: 'AssetCreator',
      did: slot.fee.did,
    });
    expect(outsider.rows[0].status?.status).toBe(
      inject('chainTestPool').feeClaimExpired ? 'expired' : 'missing',
    );
  }, 120_000);

  it('resolves the identity the chain checks for each key', async (ctx) => {
    if (!isGated(requirements.requirements)) ctx.skip(NOT_GATED);
    const unregistered = newDartKeys();
    keys.push(unregistered);
    const randomEnc = publicKeysOf(unregistered).encryptionPublicKey;
    const result = await queryAssetRoleClaims(api, {
      auditors: [auditorEnc, mediatorEnc, randomEnc],
      mediators: [auditorEnc, mediatorEnc, randomEnc],
    });
    const didOf = (role: RoleKind, enc: string) =>
      result.rows.find((r) => r.role === role && r.encryptionKey === enc);
    // Auditor rows through encryptionKeyDid, mediator rows through the account.
    expect(didOf('Auditor', auditorEnc)?.did).toBe(slot.auditor.did);
    expect(didOf('Auditor', mediatorEnc)?.did).toBe(slot.mediator.did);
    expect(didOf('Mediator', auditorEnc)?.did).toBe(slot.auditor.did);
    expect(didOf('Mediator', mediatorEnc)?.did).toBe(slot.mediator.did);
    for (const role of ['Auditor', 'Mediator'] as const) {
      expect(didOf(role, randomEnc)).toEqual({
        role,
        encryptionKey: randomEnc,
        did: null,
      });
    }
  });

  it('an expired claim reads as expired', async (ctx) => {
    if (!isGated(requirements.requirements)) ctx.skip(NOT_GATED);
    if (!inject('chainTestPool').feeClaimExpired) {
      ctx.skip('the chain refused to add the expired claim');
    }
    const result = await queryIdentityRoleClaims(api, slot.fee.did);
    expect(result.roles).toEqual({
      AssetCreator: {
        status: 'expired',
        issuer: aliceDid,
        expiredAt: FEE_EXPIRED_CLAIM.expiry,
      },
      Auditor: { status: 'missing' },
      Mediator: { status: 'missing' },
    });
  });
});
