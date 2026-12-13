// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// Asset administration: freezing and unfreezing an asset as its owner, and replacing its
// auditors and mediators, with the events, the asset leaf and the refusals. Also what a freeze
// does to transfers of an asset that legs hide (the library refuses to build on a frozen leaf;
// transfers created before the freeze, and proofs built before it, still go through), and what
// a key update does to the readers and mediators of transfers created before and after it.
// Signs only with this file's pool slot (no Root: a Root freeze is not tested here).
import { readAssetState } from '@/dev/chain/assets';
import type { SlotMember } from '@/test/chain';
import {
  connectDevChain,
  createTestAsset,
  newDartKeys,
  registerDartAccount,
  sendAs,
  submitterFor,
  takeSlot,
} from '@/test/chain';
import { publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import type { BTreeMap, BTreeSet } from '@polkadot/types';
import type {
  PolymeshDartBpKeysAccountPublicKey,
  PolymeshDartBpKeysEncryptionPublicKey,
} from '@polkadot/types/lookup';
import type { AccountKeys } from '@polymesh/dart-wasm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AssetAdminRefusedError } from '../assetAdminErrors';
import { queryAssetKeySet } from '../assetKeys';
import { MissingRoleClaimError } from '../createAsset';
import { createDirectDart } from '../dartDirect';
import { readStoredState } from '../helpers';
import { mintConfidentialAsset } from '../mintAsset';
import { registerConfidentialAsset } from '../registerAsset';
import { isGated, queryAssetRoleClaims } from '../roleClaims';
import {
  assetRootMaxAgeMs,
  queryAssetFreeze,
  setConfidentialAssetFrozen,
} from '../setAssetFrozen';
import {
  affirmSettlementMediator,
  affirmSettlementReceiver,
  affirmSettlementSender,
  buildSettlementProof,
  claimAssets,
  createSettlement,
  decryptSettlement,
  updateSenderCounter,
} from '../settlement';
import {
  AssetKeysChangedError,
  UPDATE_KEYS_MISSING_ROLE_CLAIM_MESSAGE,
  updateConfidentialAssetKeys,
} from '../updateAssetKeys';

const MINT = 1_000n;
const NOT_GATED = 'this chain sets no required claims';

interface Member extends SlotMember {
  keys: AccountKeys;
  /** Saved account states by asset ID. */
  store: Map<string, AccountAssetStateRecord>;
}

describe('asset administration on the dev chain', () => {
  let api: ApiPromise;
  const m = {} as Record<
    'issuer' | 'receiver' | 'mediator' | 'auditor' | 'fee',
    Member
  >;
  // F: freeze tests; G: transfers across a freeze; K: key updates; R: readers across an update.
  let F: string;
  let G: string;
  let K: string;
  let R: string;

  const enc = (who: Member) => publicKeysOf(who.keys).encryptionPublicKey;
  const acc = (who: Member) => publicKeysOf(who.keys).accountPublicKey;
  const submit = (who: Member) => submitterFor(api, who.pair);
  const persistFor = (who: Member) => (record: AccountAssetStateRecord) => {
    who.store.set(record.assetId, record);
  };
  const stored = (who: Member, assetId: string) => {
    const record = who.store.get(assetId);
    if (!record) throw new Error(`no stored state for asset ${assetId}`);
    return record;
  };
  const legParams = (
    who: Member,
    settlementId: string,
    assetId: string,
    amount?: bigint,
  ) => ({
    settlementId,
    legId: 0,
    assetId,
    amount,
    record: stored(who, assetId),
    polkadotApi: api,
    dart: createDirectDart(who.keys),
    submitTransaction: submit(who),
    persistState: persistFor(who),
  });
  const frozenOf = async (assetId: string) =>
    (await api.query.confidentialAssets.assetFrozen(assetId))
      .unwrapOr(undefined)
      ?.type.toString();
  const keysHexOf = async (assetId: string) =>
    (await api.query.confidentialAssets.keys(assetId)).unwrap().toHex();
  const leafOf = async (assetId: string) =>
    (await api.query.confidentialAssets.assetLeaves(assetId)).unwrap().toHex();
  const freeze = (assetId: string, frozen: boolean, who = m.issuer) =>
    setConfidentialAssetFrozen({
      assetId,
      frozen,
      polkadotApi: api,
      submitTransaction: submit(who),
    });
  /** Unfreezes `assetId` if it is frozen (cleanup in a `finally`). */
  const ensureUnfrozen = async (assetId: string) => {
    if ((await frozenOf(assetId)) !== undefined) await freeze(assetId, false);
  };
  /** The asset's state as the chain holds it; `frozen` overrides the chain's flag. */
  const assetStateOf = async (assetId: string, frozen?: boolean) =>
    (await readAssetState(api, Number(assetId), frozen)).state;
  /** A one-leg settlement issuer → receiver of `amount` of `assetId`. */
  const settle = async (
    assetId: string,
    amount: bigint,
    memo: string,
    options: {
      frozen?: boolean;
      submitTransaction?: ReturnType<typeof submit>;
    } = {},
  ) => {
    const assetState = await assetStateOf(assetId, options.frozen);
    const senderPublicKeys = m.issuer.keys.publicKeys();
    const receiverPublicKeys = m.receiver.keys.publicKeys();
    try {
      return await createSettlement({
        legs: [{ amount, senderPublicKeys, receiverPublicKeys, assetState }],
        memo,
        polkadotApi: api,
        dart: createDirectDart(m.issuer.keys),
        submitTransaction: options.submitTransaction ?? submit(m.issuer),
      });
    } finally {
      assetState.free();
      senderPublicKeys.free();
      receiverPublicKeys.free();
    }
  };
  const settlementStatus = async (settlementId: string) =>
    (await api.query.confidentialAssets.settlementState(settlementId))
      .unwrapOr(undefined)
      ?.type.toString();
  const mediatorStatus = async (settlementId: string) =>
    (
      await api.query.confidentialAssets.legAffirmationStatus(settlementId, 0, {
        Mediator: 0,
      })
    )
      .unwrapOr(undefined)
      ?.type.toString();
  const updateKeys = (
    assetId: string,
    auditors: string[],
    mediators: string[],
    expected: Awaited<ReturnType<typeof queryAssetKeySet>>,
    submitTransaction = submit(m.issuer),
  ) =>
    updateConfidentialAssetKeys({
      assetId,
      auditors,
      mediators,
      expected,
      polkadotApi: api,
      submitTransaction,
    });

  beforeAll(async () => {
    api = await connectDevChain();
    const slot = await takeSlot();
    for (const role of [
      'issuer',
      'receiver',
      'mediator',
      'auditor',
      'fee',
    ] as const) {
      m[role] = { ...slot[role], keys: newDartKeys(), store: new Map() };
    }
    // Each registers its own keys (bound to the signer's identity), in the same block.
    await Promise.all(
      Object.values(m).map((who) =>
        registerDartAccount(api, who.pair, who.did, who.keys),
      ),
    );

    const create = async (
      name: string,
      options: { auditors?: string[]; mediators?: Map<string, string> },
    ) =>
      String(
        await createTestAsset(api, m.issuer.pair, {
          name: `admin ${name} ${Date.now()}`,
          symbol: `BFIVE${name}`,
          ...options,
        }),
      );
    F = await create('F', { auditors: [enc(m.issuer)] });
    G = await create('G', { auditors: [enc(m.issuer)] });
    K = await create('K', { auditors: [enc(m.issuer)] });
    R = await create('R', {
      mediators: new Map([[acc(m.mediator), enc(m.mediator)]]),
    });

    // The issuer and the receiver hold G and R; the issuer mints both.
    for (const assetId of [G, R]) {
      await Promise.all(
        [m.issuer, m.receiver].map((who) =>
          registerConfidentialAsset({
            assetId: Number(assetId),
            did: who.did,
            polkadotApi: api,
            dart: createDirectDart(who.keys),
            submitTransaction: submit(who),
            persistState: persistFor(who),
          }),
        ),
      );
      await mintConfidentialAsset({
        did: m.issuer.did,
        amount: MINT,
        record: stored(m.issuer, assetId),
        polkadotApi: api,
        dart: createDirectDart(m.issuer.keys),
        submitTransaction: submit(m.issuer),
        persistState: persistFor(m.issuer),
      });
    }
  }, 600_000);

  afterAll(async () => {
    for (const who of Object.values(m)) who.keys?.clear();
    await api?.disconnect();
  });

  it('freezes and unfreezes as the owner, with the events and the leaf', async () => {
    const leaf0 = await leafOf(F);
    try {
      const frozen = await freeze(F, true);
      expect(frozen.changed).toBe(true);
      expect(frozen.origin).toBe('Issuer');
      expect(frozen.assetLeaf).toBeDefined();
      expect(frozen.assetLeaf).not.toBe(leaf0);
      expect(await frozenOf(F)).toBe('Issuer');
      const read = await queryAssetFreeze(api, F);
      expect(read.frozenBy).toBe('Issuer');
      expect(read.assetLeaf).toBe(frozen.assetLeaf);

      const unfrozen = await freeze(F, false);
      expect(unfrozen.changed).toBe(true);
      expect(unfrozen.origin).toBe('Issuer');
      expect(await frozenOf(F)).toBeUndefined();
      // The unfrozen leaf is the one from before the freeze.
      expect(await leafOf(F)).toBe(leaf0);
      expect(unfrozen.assetLeaf).toBe(leaf0);
      expect((await queryAssetFreeze(api, F)).frozenBy).toBeNull();
    } finally {
      await ensureUnfrozen(F);
    }
  }, 180_000);

  it('repeating a freeze is accepted and changes nothing', async () => {
    try {
      await freeze(F, true);
      const leaf = await leafOf(F);
      const again = await freeze(F, true);
      expect(again.changed).toBe(false);
      expect(again.origin).toBeUndefined();
      expect(again.assetLeaf).toBeUndefined();
      expect(await frozenOf(F)).toBe('Issuer');
      expect(await leafOf(F)).toBe(leaf);
    } finally {
      await ensureUnfrozen(F);
    }
  }, 180_000);

  it('refuses a non-owner', async () => {
    const keysBefore = await keysHexOf(F);
    const freezeErr = await freeze(F, true, m.receiver).catch(
      (e: unknown) => e,
    );
    expect(freezeErr).toBeInstanceOf(AssetAdminRefusedError);
    expect((freezeErr as AssetAdminRefusedError).dispatchError).toBe(
      'NotAssetOwner',
    );

    const expected = await queryAssetKeySet(api, F);
    const updateErr = await updateKeys(
      F,
      [enc(m.auditor)],
      [],
      expected,
      submit(m.receiver),
    ).catch((e: unknown) => e);
    expect(updateErr).toBeInstanceOf(AssetAdminRefusedError);
    expect((updateErr as AssetAdminRefusedError).dispatchError).toBe(
      'NotAssetOwner',
    );
    expect(await frozenOf(F)).toBeUndefined();
    expect(await keysHexOf(F)).toBe(keysBefore);
  }, 180_000);

  it('an asset that does not exist is AssetMissing', async () => {
    const err = await freeze('4000000000', true).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AssetAdminRefusedError);
    expect((err as AssetAdminRefusedError).dispatchError).toBe('AssetMissing');
  }, 120_000);

  it('on a frozen asset the library refuses to build a transfer; registration and a key update still work', async () => {
    try {
      await freeze(F, true);
      const submitTransaction = vi.fn(submit(m.issuer));
      const err = await settle(F, 1n, 'frozen', {
        submitTransaction,
      }).catch((e: unknown) => e);
      expect(submitTransaction).not.toHaveBeenCalled();
      expect(err).toMatchObject({ name: 'DartWasmError', code: 'ProofFailed' });

      await registerConfidentialAsset({
        assetId: Number(F),
        did: m.receiver.did,
        polkadotApi: api,
        dart: createDirectDart(m.receiver.keys),
        submitTransaction: submit(m.receiver),
        persistState: persistFor(m.receiver),
      });

      const expected = await queryAssetKeySet(api, F);
      await updateKeys(F, [enc(m.auditor)], [], expected);
      expect((await queryAssetKeySet(api, F)).auditors).toEqual([
        enc(m.auditor),
      ]);
      expect(await frozenOf(F)).toBe('Issuer');
    } finally {
      await ensureUnfrozen(F);
    }
  }, 300_000);

  it('a transfer created before the freeze completes after it', async () => {
    try {
      const { settlementId } = await settle(G, 100n, 'in flight');
      await freeze(G, true);
      await affirmSettlementSender(legParams(m.issuer, settlementId, G, 100n));
      await affirmSettlementReceiver(
        legParams(m.receiver, settlementId, G, 100n),
      );
      await claimAssets(legParams(m.receiver, settlementId, G));
      await updateSenderCounter(legParams(m.issuer, settlementId, G));
      expect(await settlementStatus(settlementId)).toBe('Finalized');
      expect(readStoredState(stored(m.receiver, G)).balance).toBe(100n);
      expect(await frozenOf(G)).toBe('Issuer');
    } finally {
      await ensureUnfrozen(G);
    }
  }, 600_000);

  it('a proof built before the freeze is accepted after it', async () => {
    expect(assetRootMaxAgeMs(api)).toBe(86_400_000);
    try {
      const assetState = await assetStateOf(G);
      const senderPublicKeys = m.issuer.keys.publicKeys();
      const receiverPublicKeys = m.receiver.keys.publicKeys();
      let built: Awaited<ReturnType<typeof buildSettlementProof>>;
      try {
        built = await buildSettlementProof({
          legs: [
            {
              amount: 5n,
              senderPublicKeys,
              receiverPublicKeys,
              assetState,
            },
          ],
          memo: 'pre-freeze proof',
          polkadotApi: api,
          dart: createDirectDart(m.issuer.keys),
        });
      } finally {
        assetState.free();
        senderPublicKeys.free();
        receiverPublicKeys.free();
      }
      await freeze(G, true);
      await sendAs(
        api,
        m.issuer.pair,
        api.tx.confidentialAssets.createSettlement(built.proofHex),
      );
      expect(await settlementStatus(built.settlementRef)).toBe('Pending');
    } finally {
      await ensureUnfrozen(G);
    }
  }, 300_000);

  it('a proof that claims an unfrozen leaf on a root after the freeze is refused', async () => {
    try {
      await freeze(G, true);
      const err = await settle(G, 5n, 'claims unfrozen', {
        frozen: false,
      }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err).toMatchObject({ name: 'TransactionError' });
      expect((err as Error).message).toMatch(/InvalidProof/);
    } finally {
      await ensureUnfrozen(G);
    }
  }, 300_000);

  describe('key updates', () => {
    let firstExpected: Awaited<ReturnType<typeof queryAssetKeySet>>;

    it('replaces the key set, with the event and the leaf', async () => {
      firstExpected = await queryAssetKeySet(api, K);
      expect(firstExpected.auditors).toEqual([enc(m.issuer)]);
      const leafBefore = await leafOf(K);
      const result = await updateKeys(
        K,
        [enc(m.auditor)],
        [enc(m.receiver)],
        firstExpected,
      );
      expect(result.mediators).toEqual([
        { accountKey: acc(m.receiver), encryptionKey: enc(m.receiver) },
      ]);
      expect(result.auditors).toEqual([enc(m.auditor)]);
      expect(result.assetLeaf).not.toBe(leafBefore);
      expect(await leafOf(K)).toBe(result.assetLeaf);

      const keys = (await api.query.confidentialAssets.keys(K)).unwrap();
      expect([...keys.mediators].map((k) => k.toHex())).toEqual([
        acc(m.receiver),
      ]);
      expect([...keys.encKeys].map((k) => k.toHex()).sort()).toEqual(
        [enc(m.auditor), enc(m.receiver)].sort(),
      );
      const set = await queryAssetKeySet(api, K);
      expect(set).toMatchObject({
        auditors: [enc(m.auditor)],
        mediators: [
          { accountKey: acc(m.receiver), encryptionKey: enc(m.receiver) },
        ],
        usesSharedKey: false,
      });
    }, 180_000);

    it('a second update from the old snapshot is stopped before submitting', async () => {
      const submitTransaction = vi.fn(submit(m.issuer));
      const err = await updateKeys(
        K,
        [enc(m.issuer)],
        [],
        firstExpected,
        submitTransaction,
      ).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AssetKeysChangedError);
      expect(submitTransaction).not.toHaveBeenCalled();
      const current = await queryAssetKeySet(api, K);
      expect((err as AssetKeysChangedError).current.encoded).toBe(
        current.encoded,
      );
    }, 120_000);

    it('the chain checks the role of every key in the new list, and the role-claim query agrees', async (ctx) => {
      const { requirements } = await queryAssetRoleClaims(api, {
        auditors: [],
        mediators: [],
      });
      if (!isGated(requirements)) ctx.skip(NOT_GATED);
      const keysBefore = await keysHexOf(K);

      // (a) An auditor whose identity holds no Auditor claim.
      const checkA = await queryAssetRoleClaims(api, {
        auditors: [enc(m.fee)],
        mediators: [],
      });
      expect(checkA.ok).toBe(false);
      expect(checkA.rows.map((r) => r.role)).toEqual(['Auditor']);
      expect(checkA.rows[0].status?.status).toBe('missing');
      const errA = await updateKeys(
        K,
        [enc(m.fee)],
        [],
        await queryAssetKeySet(api, K),
      ).catch((e: unknown) => e);
      expect(errA).toBeInstanceOf(MissingRoleClaimError);
      expect((errA as Error).message).toBe(
        UPDATE_KEYS_MISSING_ROLE_CLAIM_MESSAGE,
      );

      // (b) A mediator whose identity holds only the Auditor claim.
      const checkB = await queryAssetRoleClaims(api, {
        auditors: [],
        mediators: [enc(m.auditor)],
      });
      expect(checkB.ok).toBe(false);
      const errB = await updateKeys(
        K,
        [],
        [enc(m.auditor)],
        await queryAssetKeySet(api, K),
      ).catch((e: unknown) => e);
      expect(errB).toBeInstanceOf(MissingRoleClaimError);

      // (c) Nothing changed.
      expect(await keysHexOf(K)).toBe(keysBefore);
    }, 240_000);

    it('refuses keys the chain does not know, and an empty list', async () => {
      const unknown = newDartKeys();
      try {
        const unknownEnc = publicKeysOf(unknown).encryptionPublicKey;
        const errAuditor = await updateKeys(
          K,
          [unknownEnc],
          [],
          await queryAssetKeySet(api, K),
        ).catch((e: unknown) => e);
        expect(errAuditor).toBeInstanceOf(AssetAdminRefusedError);
        expect((errAuditor as AssetAdminRefusedError).dispatchError).toBe(
          'EncryptionKeyMissing',
        );

        const submitTransaction = vi.fn(submit(m.issuer));
        await expect(
          updateKeys(
            K,
            [],
            [unknownEnc],
            await queryAssetKeySet(api, K),
            submitTransaction,
          ),
        ).rejects.toThrow(/is not registered on-chain/);
        expect(submitTransaction).not.toHaveBeenCalled();
      } finally {
        unknown.clear();
      }

      await expect(
        updateKeys(K, [], [], await queryAssetKeySet(api, K)),
      ).rejects.toThrow('at least one auditor or mediator');
      const raw = await sendAs(
        api,
        m.issuer.pair,
        api.tx.confidentialAssets.updateAssetKeys(
          K,
          api.createType(
            'BTreeMap<PolymeshDartBpKeysAccountPublicKey, PolymeshDartBpKeysEncryptionPublicKey>',
            new Map(),
          ) as BTreeMap<
            PolymeshDartBpKeysAccountPublicKey,
            PolymeshDartBpKeysEncryptionPublicKey
          >,
          api.createType(
            'BTreeSet<PolymeshDartBpKeysEncryptionPublicKey>',
            [],
          ) as BTreeSet<PolymeshDartBpKeysEncryptionPublicKey>,
        ),
      ).catch((e: unknown) => e);
      expect((raw as Error).message).toMatch(/NoAuditorsOrMediators/);
    }, 240_000);
  });

  it('a transfer keeps the mediators and readers it was created with', async () => {
    const bounds = { maxAmount: MINT };
    const s1 = await settle(R, 70n, 'before update');

    await updateKeys(R, [enc(m.auditor)], [], await queryAssetKeySet(api, R));

    // The old mediator still decides on S1, and still reads it.
    await affirmSettlementMediator({
      settlementId: s1.settlementId,
      legId: 0,
      assetId: R,
      amount: 70n,
      accept: true,
      polkadotApi: api,
      dart: createDirectDart(m.mediator.keys),
      submitTransaction: submit(m.mediator),
    });
    expect(await mediatorStatus(s1.settlementId)).toBe('Affirmed');
    const oldReadsS1 = await decryptSettlement({
      settlementId: s1.settlementId,
      legId: 0,
      polkadotApi: api,
      dart: createDirectDart(m.mediator.keys),
      ...bounds,
    });
    expect(oldReadsS1.decryptedAs).toBe('mediator');
    expect(oldReadsS1.leg.amount).toBe('70');
    // The new auditor can't read S1.
    await expect(
      decryptSettlement({
        settlementId: s1.settlementId,
        legId: 0,
        polkadotApi: api,
        dart: createDirectDart(m.auditor.keys),
        ...bounds,
      }),
    ).rejects.toThrow();

    // S2, created after the update: the new auditor reads it, the old mediator doesn't, and
    // it has no mediator.
    const s2 = await settle(R, 30n, 'after update');
    const newReadsS2 = await decryptSettlement({
      settlementId: s2.settlementId,
      legId: 0,
      polkadotApi: api,
      dart: createDirectDart(m.auditor.keys),
      ...bounds,
    });
    expect(newReadsS2.decryptedAs).toBe('auditor');
    expect(newReadsS2.leg.amount).toBe('30');
    await expect(
      decryptSettlement({
        settlementId: s2.settlementId,
        legId: 0,
        polkadotApi: api,
        dart: createDirectDart(m.mediator.keys),
        ...bounds,
      }),
    ).rejects.toThrow();
    expect(await mediatorStatus(s2.settlementId)).toBeUndefined();
  }, 600_000);
});
