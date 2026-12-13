// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// Instant settlements across browsers: a coordinator with no key builds a draft for a
// submitter, and each party (sender = issuer, receiver, mediator; fixtures/oneAssetSettlement.ts)
// answers it from its own "browser": its own record store and its own `createDirectDart(keys)`.
// Files cross between them only as `serializeSettlementFile` text.
import { readAssetState } from '@/dev/chain/assets';
import type { SettlementDraftRecord } from '@/services/storage/draftStorage';
import { findInstantAffirmationUpdates } from '@/services/transaction/events';
import type { SubmitTransaction } from '@/services/transaction/types';
import type { SlotMember } from '@/test/chain';
import { submitterFor, takeSlot } from '@/test/chain';
import { publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import { sameAccount } from '@/utils/sameAccount';
import { createDartHandler } from '@/workers/dartHandler';
import type { ApiPromise } from '@polkadot/api';
import * as lib from '@polymesh/dart-wasm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DartCall, DartKeylessApi } from '../dartApi';
import { createDartApi, fromWireError } from '../dartApi';
import { createDirectDart } from '../dartDirect';
import { assertSpendable, restoreAccountAssetState } from '../helpers';
import { mintConfidentialAsset } from '../mintAsset';
import type {
  InstantSettlementLeg,
  SettlementDraftV1,
  SettlementProofsV1,
} from '../settlement';
import {
  BundleIncompleteError,
  BundleRefusedLocallyError,
  DRAFT_TYPE,
  InstantSettlementRefusedError,
  PROOFS_TYPE,
  SettlementDraftError,
  addProofsToDraft,
  buildDraftProofs,
  buildSettlementBundle,
  checkDraftAnswer,
  createSettlementDraft,
  draftProgress,
  openSettlementDraft,
  parseSettlementFile,
  readDraftRoles,
  serializeSettlementFile,
  submitInstantSettlementBundle,
  withdrawHandedOverProof,
} from '../settlement';
import { resolveAccountStates } from '../stateHealth';
import type { Party } from './fixtures/oneAssetSettlement';
import {
  MINTED,
  oneAssetSettlementFixture,
} from './fixtures/oneAssetSettlement';

/** A browser with no key: only the keyless calls work. */
function keylessDart(): DartKeylessApi {
  const handler = createDartHandler(lib);
  let nextId = 1;
  const call: DartCall = async (op, args) => {
    const request = structuredClone({ id: nextId++, op, args });
    const response = structuredClone(handler.handle(request));
    if (!response.ok) throw fromWireError(response.error);
    return response.result as never;
  };
  return createDartApi(call, () => null);
}

describe('instant settlements across browsers (drafts) on the dev chain', () => {
  const f = oneAssetSettlementFixture({
    name: 'drafts',
    symbol: 'BTWOB',
  });
  const { sender, receiver, mediator, stored, stateOf, persistFor } = f;
  let api: ApiPromise;
  let fee: SlotMember;
  let genesisHash: string;
  const coordinator = keylessDart();
  beforeAll(async () => {
    ({ api } = f.ctx);
    fee = (await takeSlot()).fee;
    genesisHash = api.genesisHash.toHex();
  });

  const accountOf = (p: Party) => publicKeysOf(p.keys).accountPublicKey;
  const all = () => [sender, receiver, mediator];
  const readStateOf =
    (p: Party) =>
    (_account: string, assetId: string): AccountAssetStateRecord | null =>
      p.store.get(assetId) ?? null;
  const resolve = (p: Party) =>
    resolveAccountStates({
      polkadotApi: api,
      accountPublicKey: accountOf(p),
      listStates: () => [...p.store.values()],
      readState: readStateOf(p),
      persistState: persistFor(p),
      removeState: (_a, assetId) => p.store.delete(assetId),
    });
  /** A party's stored answer (a proofs file's text), checked as the draft dialog does. */
  const liveness = (p: Party, proofsText: string) => {
    const file = parseSettlementFile(proofsText) as SettlementProofsV1;
    return checkDraftAnswer({
      settlementRef: file.settlementRef,
      accountPublicKey: accountOf(p),
      proofs: file.proofs,
      dart: coordinator,
      resolve: () => resolve(p),
      listStates: () => [...p.store.values()],
    });
  };
  const handedOverRef = (p: Party) =>
    stored(p).pendingTx?.handedOver?.settlementRef;
  const expectSpendable = (p: Party) => {
    const record = stored(p);
    const state = restoreAccountAssetState(record.stateBytes);
    try {
      expect(() => assertSpendable(record, state)).not.toThrow();
    } finally {
      state.free();
    }
  };

  /** The coordinator (no key) creates a one-leg draft from the sender to the receiver. */
  const createDraft = async (submitter: string, amount: bigint) => {
    const { assetId } = f.ctx;
    const { state: assetState } = await readAssetState(api, assetId);
    const leg: InstantSettlementLeg = {
      amount,
      senderPublicKeys: sender.keys.publicKeys(),
      receiverPublicKeys: receiver.keys.publicKeys(),
      assetState,
      mediatorAccountKeys: [accountOf(mediator)],
    };
    try {
      const created = await createSettlementDraft({
        legs: [leg],
        memo: 'draft',
        submitter,
        genesisHash,
        polkadotApi: api,
        dart: coordinator,
      });
      const record: SettlementDraftRecord = {
        version: 1,
        draft: created.draft,
        mediatorCounts: created.mediatorCounts,
        received: [],
        answers: [],
        savedAt: 0,
      };
      return { text: serializeSettlementFile(created.draft), record, created };
    } finally {
      leg.senderPublicKeys.free();
      leg.receiverPublicKeys.free();
      assetState.free();
    }
  };

  const openAs = async (p: Party, draftText: string) => {
    const draft = parseSettlementFile(draftText);
    expect(draft.type).toBe(DRAFT_TYPE);
    const dart = createDirectDart(p.keys);
    const opened = await openSettlementDraft({
      draft: draft as SettlementDraftV1,
      genesisHash,
      polkadotApi: api,
      dart,
    });
    return { opened, dart };
  };

  /** A party opens the draft text, reads its role and answers: the proofs file's text. */
  const answer = async (p: Party, draftText: string) => {
    const { opened, dart } = await openAs(p, draftText);
    const roles = await readDraftRoles({
      opened,
      dart,
      resolveBounds: async () => ({
        maxAmount: 10_000n,
        maxAssetId: f.ctx.assetId,
      }),
    });
    expect(roles.length).toBe(1);
    const built = await buildDraftProofs({
      opened,
      roles,
      accountPublicKey: accountOf(p),
      polkadotApi: api,
      dart,
      readState: readStateOf(p),
      persistState: persistFor(p),
    });
    return serializeSettlementFile(built.response);
  };

  const collect = async (record: SettlementDraftRecord, texts: string[]) => {
    let r = record;
    for (const text of texts) {
      const file = parseSettlementFile(text);
      expect(file.type).toBe(PROOFS_TYPE);
      const out = await addProofsToDraft({
        record: r,
        file: file as SettlementProofsV1,
        dart: coordinator,
      });
      expect(out.results.every((x) => x.ok)).toBe(true);
      r = out.record;
    }
    return r;
  };

  /** A submitter signing as `pair`, counting what it sends; checks the expected signer. */
  const submitAs = (
    member: SlotMember,
    opts: { ignoreExpected?: boolean } = {},
  ) => {
    const submit = submitterFor(api, member.pair);
    const fn = (async (args) => {
      if (!opts.ignoreExpected) {
        expect(args.expectedSigner).toBeDefined();
        expect(sameAccount(args.expectedSigner!, member.pair.address)).toBe(
          true,
        );
      }
      fn.sent += 1;
      return submit(args);
    }) as SubmitTransaction & { sent: number };
    fn.sent = 0;
    return fn;
  };

  const settlementStatus = async (ref: string) =>
    (await api.query.confidentialAssets.settlementState(ref))
      .unwrapOr(undefined)
      ?.type.toString();

  beforeEach(async () => {
    // Each test starts from committed states.
    for (const p of all()) await resolve(p);
  });

  let firstDraftText: string;
  let firstSenderProofs: string;

  it('three parties in three stores settle through a submitter that holds no key', async () => {
    const before = { sender: stateOf(sender), receiver: stateOf(receiver) };
    expect(before.sender.balance).toBe(MINTED);
    const { text, record } = await createDraft(fee.pair.address, 10n);
    firstDraftText = text;
    // The draft holds no amount, asset or party key.
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(
      [
        'type',
        'version',
        'genesisHash',
        'submitter',
        'settlementRef',
        'settlementProof',
        'legCount',
        'rootBlock',
        'createdAt',
      ].sort(),
    );

    const fromMediator = await answer(mediator, text);
    const fromReceiver = await answer(receiver, text);
    const fromSender = await answer(sender, text);
    firstSenderProofs = fromSender;
    for (const p of [sender, receiver]) {
      expect(handedOverRef(p)).toBe(record.draft.settlementRef);
      expect(stored(p).pendingUnknown).toBe(true);
      expect(stored(p).pendingTx?.mortalUntilBlock).toBeUndefined();
    }

    const collected = await collect(record, [
      fromMediator,
      fromReceiver,
      fromSender,
    ]);
    expect(draftProgress(collected).complete).toBe(true);

    const bundle = parseSettlementFile(
      serializeSettlementFile(
        await buildSettlementBundle({
          draft: collected.draft,
          proofs: collected.received,
          dart: coordinator,
        }),
      ),
    );
    if (bundle.type !== 'polymesh-confidential-settlement-bundle') {
      throw new Error('not a bundle');
    }
    const submit = submitAs(fee);
    const result = await submitInstantSettlementBundle({
      source: { bundleHex: bundle.proof },
      settlementRef: bundle.settlementRef,
      submitter: bundle.submitter,
      polkadotApi: api,
      dart: coordinator,
      submitTransaction: submit,
      // The submitter's browser holds no key of the transfer.
      localAccounts: [],
    });
    expect(submit.sent).toBe(1);
    expect(await settlementStatus(bundle.settlementRef)).toBe('Finalized');

    // Each party's record is still handed over until its own browser checks the chain.
    for (const p of [sender, receiver]) {
      expect(handedOverRef(p)).toBe(bundle.settlementRef);
    }
    const updates = findInstantAffirmationUpdates(
      result.events,
      api,
      bundle.settlementRef,
    );
    for (const [p, role, moved] of [
      [sender, 'sender', -10n],
      [receiver, 'receiver', 10n],
    ] as const) {
      const [report] = await resolve(p);
      expect(report.resolution).toBe('committed');
      const event = updates.find((u) => u.role === role)!;
      expect(stored(p).leafIndex).toBe(event.leafIndex.toString());
      expect(stored(p).pendingUnknown).toBeUndefined();
      expect(stored(p).pendingTx).toBeUndefined();
      expect(stateOf(p).balance).toBe(before[role].balance + moved);
      expectSpendable(p);
    }
  }, 600_000);

  it('proofs built for another submitter are refused, and stay handed over', async () => {
    const { text, record } = await createDraft(receiver.pair.address, 10n);
    const collected = await collect(record, [
      await answer(mediator, text),
      await answer(receiver, text),
      await answer(sender, text),
    ]);
    const submit = submitAs(fee, { ignoreExpected: true });
    const err = await submitInstantSettlementBundle({
      source: {
        settlementProofHex: collected.draft.settlementProof,
        proofs: collected.received,
      },
      settlementRef: collected.draft.settlementRef,
      submitter: collected.draft.submitter,
      polkadotApi: api,
      dart: coordinator,
      // Signed by another account than the proofs were built for, without the guard.
      submitTransaction: (args) =>
        submit({ ...args, expectedSigner: undefined }),
      localAccounts: [],
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstantSettlementRefusedError);
    expect((err as InstantSettlementRefusedError).dispatchError).toBe(
      'InvalidProof',
    );
    expect(submit.sent).toBe(1);
    expect(
      await settlementStatus(collected.draft.settlementRef),
    ).toBeUndefined();
    for (const p of [sender, receiver]) {
      expect(handedOverRef(p)).toBe(collected.draft.settlementRef);
      const [report] = await resolve(p);
      expect(report).toMatchObject({
        status: 'pending',
        waitingFor: 'proofExpiry',
      });
      expect(handedOverRef(p)).toBe(collected.draft.settlementRef);
    }
  }, 600_000);

  it('a withdrawn proof that is submitted anyway is restored', async () => {
    // The proofs of test 2 are withdrawn: both states spendable again.
    for (const p of [sender, receiver]) {
      await withdrawHandedOverProof({
        accountPublicKey: accountOf(p),
        assetId: String(f.ctx.assetId),
        readState: readStateOf(p),
        persistState: persistFor(p),
      });
      expectSpendable(p);
    }
    const before = { sender: stateOf(sender), receiver: stateOf(receiver) };
    const { text, record } = await createDraft(fee.pair.address, 10n);
    const collected = await collect(record, [
      await answer(sender, text),
      await answer(receiver, text),
      await answer(mediator, text),
    ]);
    const shelfBefore = stored(receiver).shelved?.length ?? 0;
    await withdrawHandedOverProof({
      accountPublicKey: accountOf(receiver),
      assetId: String(f.ctx.assetId),
      readState: readStateOf(receiver),
      persistState: persistFor(receiver),
    });
    expectSpendable(receiver);
    expect(stored(receiver).shelved?.length).toBe(shelfBefore + 1);

    const submit = submitAs(fee);
    const result = await submitInstantSettlementBundle({
      source: {
        settlementProofHex: collected.draft.settlementProof,
        proofs: collected.received,
      },
      settlementRef: collected.draft.settlementRef,
      submitter: collected.draft.submitter,
      polkadotApi: api,
      dart: coordinator,
      submitTransaction: submit,
      localAccounts: [],
    });
    expect(await settlementStatus(collected.draft.settlementRef)).toBe(
      'Finalized',
    );
    const updates = findInstantAffirmationUpdates(
      result.events,
      api,
      collected.draft.settlementRef,
    );
    const [receiverReport] = await resolve(receiver);
    expect(receiverReport.resolution).toBe('restoredAndCommitted');
    expect(stored(receiver).leafIndex).toBe(
      updates.find((u) => u.role === 'receiver')!.leafIndex.toString(),
    );
    expect(stateOf(receiver).balance).toBe(before.receiver.balance + 10n);
    const [senderReport] = await resolve(sender);
    expect(senderReport.resolution).toBe('committed');
    expect(stateOf(sender).balance).toBe(before.sender.balance - 10n);
    expectSpendable(receiver);
    expectSpendable(sender);
  }, 600_000);

  it('a party cancels by spending its state, and the other proofs still work in a new bundle', async () => {
    const before = { sender: stateOf(sender), receiver: stateOf(receiver) };
    const { text, record } = await createDraft(fee.pair.address, 10n);
    const fromMediator = await answer(mediator, text);
    const fromReceiver = await answer(receiver, text);
    const fromSender = await answer(sender, text);
    const collected = await collect(record, [
      fromMediator,
      fromReceiver,
      fromSender,
    ]);
    // Every stored answer is live while its state is handed over (`answerLiveness`).
    expect(await liveness(sender, fromSender)).toEqual({ live: true });
    expect(await liveness(mediator, fromMediator)).toEqual({ live: true });

    // The sender (the issuer) withdraws and mints 1 unit: its old proof's nullifier is spent.
    await withdrawHandedOverProof({
      accountPublicKey: accountOf(sender),
      assetId: String(f.ctx.assetId),
      readState: readStateOf(sender),
      persistState: persistFor(sender),
    });
    // Withdrawn: no longer offered as good.
    expect(await liveness(sender, fromSender)).toEqual({
      live: false,
      reason: 'withdrawn',
    });
    await mintConfidentialAsset({
      did: sender.did,
      amount: 1n,
      record: stored(sender),
      polkadotApi: api,
      dart: createDirectDart(sender.keys),
      submitTransaction: submitterFor(api, sender.pair),
      persistState: persistFor(sender),
    });
    // After the update the old answer is out of date; the receiver's is still live.
    expect(await liveness(sender, fromSender)).toEqual({
      live: false,
      reason: 'outOfDate',
    });
    expect(await liveness(receiver, fromReceiver)).toEqual({ live: true });

    const submitParams = {
      source: {
        settlementProofHex: collected.draft.settlementProof,
        proofs: collected.received,
      },
      settlementRef: collected.draft.settlementRef,
      submitter: collected.draft.submitter,
      polkadotApi: api,
      dart: coordinator,
      localAccounts: [],
    };
    const checked = submitAs(fee);
    const local = await submitInstantSettlementBundle({
      ...submitParams,
      submitTransaction: checked,
    }).catch((e: unknown) => e);
    expect(local).toBeInstanceOf(BundleRefusedLocallyError);
    expect(local).toMatchObject({
      reason: 'partyStateSpent',
      legId: 0,
      role: 'sender',
    });
    expect(checked.sent).toBe(0);

    const unchecked = submitAs(fee);
    const refused = await submitInstantSettlementBundle({
      ...submitParams,
      submitTransaction: unchecked,
      skipChecks: true,
    }).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(InstantSettlementRefusedError);
    expect((refused as InstantSettlementRefusedError).dispatchError).toBe(
      'NullifierAlreadyUsed',
    );
    expect(unchecked.sent).toBe(1);

    // The sender answers again from its new state; the old receiver and mediator proofs stay.
    const newSender = await answer(sender, text);
    expect(await liveness(sender, newSender)).toEqual({ live: true });
    const again = await collect(
      {
        ...collected,
        received: collected.received.filter((e) => e.role !== 'sender'),
      },
      [newSender],
    );
    const final = submitAs(fee);
    await submitInstantSettlementBundle({
      ...submitParams,
      source: {
        settlementProofHex: again.draft.settlementProof,
        proofs: again.received,
      },
      submitTransaction: final,
    });
    expect(await settlementStatus(again.draft.settlementRef)).toBe('Finalized');
    await resolve(sender);
    await resolve(receiver);
    expect(stateOf(sender).balance).toBe(before.sender.balance + 1n - 10n);
    expect(stateOf(receiver).balance).toBe(before.receiver.balance + 10n);
    expectSpendable(sender);
    expectSpendable(receiver);
  }, 600_000);

  it('an incomplete or doubled set never reaches the chain', async () => {
    const { text, record } = await createDraft(fee.pair.address, 10n);
    const fromSender = await answer(sender, text);
    const fromReceiver = await answer(receiver, text);
    const partial = await collect(record, [fromSender, fromReceiver]);
    expect(draftProgress(partial).missing).toEqual(['leg ID 0 one mediator']);

    const submit = submitAs(fee);
    const err = await submitInstantSettlementBundle({
      source: {
        settlementProofHex: partial.draft.settlementProof,
        proofs: partial.received,
      },
      settlementRef: partial.draft.settlementRef,
      submitter: partial.draft.submitter,
      polkadotApi: api,
      dart: coordinator,
      submitTransaction: submit,
      localAccounts: [],
      missing: draftProgress(partial).missing,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BundleIncompleteError);
    expect(submit.sent).toBe(0);

    // A second sender proof for the leg: the sender withdraws and answers again.
    await withdrawHandedOverProof({
      accountPublicKey: accountOf(sender),
      assetId: String(f.ctx.assetId),
      readState: readStateOf(sender),
      persistState: persistFor(sender),
    });
    const second = parseSettlementFile(
      await answer(sender, text),
    ) as SettlementProofsV1;
    const doubled = await addProofsToDraft({
      record: partial,
      file: second,
      dart: coordinator,
    });
    expect(doubled.results[0]).toMatchObject({
      ok: false,
      reason: 'slotTaken',
    });

    // A proof of test 1's settlement, in a file for this draft.
    const foreign = parseSettlementFile(
      firstSenderProofs,
    ) as SettlementProofsV1;
    const otherRef = await addProofsToDraft({
      record: { ...partial, received: [] },
      file: { ...foreign, settlementRef: partial.draft.settlementRef },
      dart: coordinator,
    });
    expect(otherRef.results[0]).toMatchObject({
      ok: false,
      reason: 'otherSettlement',
    });

    // Leave the states spendable.
    for (const p of [sender, receiver]) {
      await withdrawHandedOverProof({
        accountPublicKey: accountOf(p),
        assetId: String(f.ctx.assetId),
        readState: readStateOf(p),
        persistState: persistFor(p),
      });
    }
  }, 600_000);

  it('a draft whose transfer is on chain cannot be answered', async () => {
    const { opened, dart } = await openAs(receiver, firstDraftText);
    expect(opened.onChain).toBe('Finalized');
    const roles = await readDraftRoles({
      opened,
      dart,
      resolveBounds: async () => ({ maxAmount: 10_000n }),
    });
    const before = stored(receiver);
    const err = await buildDraftProofs({
      opened,
      roles,
      accountPublicKey: accountOf(receiver),
      polkadotApi: api,
      dart,
      readState: readStateOf(receiver),
      persistState: persistFor(receiver),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SettlementDraftError);
    expect((err as SettlementDraftError).reason).toBe('alreadyOnChain');
    expect(stored(receiver)).toBe(before);
  }, 600_000);
});
