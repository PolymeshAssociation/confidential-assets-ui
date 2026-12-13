// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// What an observer can read of each confidential transaction. The probes record facts the
// "What the chain sees" copy depends on, each printed as one `[chain record probe]` line:
// P1 a leg proof signed by an account of another identity (no party), P2 the fee events,
// P3 a leg's encrypted size against the asset's auditor and mediator keys, P4 the signer's
// identity from public storage.
import { readAssetState } from '@/dev/chain/assets';
import type { TransactionResult } from '@/services/transaction/types';
import type { SlotMember } from '@/test/chain';
import {
  createTestAsset,
  newDartKeys,
  registerDartAccount,
  submitterFor,
  takeSlot,
} from '@/test/chain';
import { publicKeysOf } from '@/test/keys';
import type { ApiPromise } from '@polkadot/api';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ChainRecord } from '../chainRecord';
import { createDirectDart } from '../dartDirect';
import { mintConfidentialAsset } from '../mintAsset';
import { registerConfidentialAsset } from '../registerAsset';
import {
  affirmSettlementMediator,
  affirmSettlementReceiver,
  affirmSettlementSender,
  claimAssets,
  createSettlement,
  runLegStateProof,
  updateSenderCounter,
} from '../settlement';
import { oneAssetSettlementFixture } from './fixtures/oneAssetSettlement';

const eventNames = (result: TransactionResult) =>
  result.events.map(({ event }) => `${event.section}.${event.method}`);

function feePaid(api: ApiPromise, result: TransactionResult) {
  for (const { event } of result.events) {
    if (api.events.transactionPayment.TransactionFeePaid.is(event)) {
      const [who, actualFee, tip] = event.data;
      return {
        who: who.toString(),
        actualFee: actualFee.toString(),
        tip: tip.toString(),
      };
    }
  }
  return null;
}

/** The extrinsic of `result` as the block holds it: its signer and its decoded proof argument. */
async function extrinsicOf<T>(
  api: ApiPromise,
  result: TransactionResult,
  argType: string,
): Promise<{ signer: string; call: string; proof: T; proofBytes: number }> {
  const { block } = await api.rpc.chain.getBlock(result.blockHash);
  const ext = block.extrinsics[result.txIndex];
  const arg = ext.method.args[0].toU8a();
  return {
    signer: ext.signer.toString(),
    call: `${ext.method.section}.${ext.method.method}`,
    proof: api.createType(argType, arg) as T,
    proofBytes: arg.length,
  };
}

/** A leg proof's public fields, as polkadot.js decodes them. */
interface LegProofFields {
  legRef: { settlement: { toHex(): string }; legId: { toNumber(): number } };
  rootBlock: { toNumber(): number };
  updatedAccountStateCommitment: { toHex(): string };
  nullifier: { toHex(): string };
}

const LEG_PROOF_TYPE: Record<string, string> = {
  senderAffirmation: 'PolymeshDartBpAffirmationProofsSenderAffirmationProof',
  receiverAffirmation:
    'PolymeshDartBpAffirmationProofsReceiverAffirmationProof',
  receiverClaim: 'PolymeshDartBpAffirmationProofsReceiverClaimProof',
  senderUpdateCounter:
    'PolymeshDartBpAffirmationProofsSenderCounterUpdateProof',
};

/** A leg proof's record against the block's extrinsic and the account tree's leaf. */
async function expectLegRecord(
  api: ApiPromise,
  result: TransactionResult & { chainRecord: ChainRecord },
  signer: string,
  settlementId: string,
) {
  const record = result.chainRecord;
  const { call } = record.envelope;
  const ext = await extrinsicOf<LegProofFields>(
    api,
    result,
    LEG_PROOF_TYPE[call],
  );
  expect(ext.call).toBe(`confidentialAssets.${call}`);
  expect(record.envelope.signer).toBe(signer);
  expect(ext.signer).toBe(signer);
  expect(record.envelope.fee?.payer).toBe(signer);
  const [u] = record.updates;
  expect(record.updates).toHaveLength(1);
  expect(u.legRef).toEqual({
    settlementId,
    legId: ext.proof.legRef.legId.toNumber(),
  });
  expect(ext.proof.legRef.settlement.toHex()).toBe(settlementId);
  expect(u.nullifier).toBe(ext.proof.nullifier.toHex());
  expect(u.rootBlock).toBe(ext.proof.rootBlock.toNumber());
  expect(u.proofCommitment).toBe(
    ext.proof.updatedAccountStateCommitment.toHex(),
  );
  expect(u.matches).toBe(true);
  const leaf = await api.query.confidentialAssets.accountLeaves(
    u.event!.leafIndex,
  );
  expect(leaf.unwrap().toHex()).toBe(u.proofCommitment);
  expect(record.proof).toEqual({ bytes: ext.proofBytes, count: 1 });
}

describe('the public record of each transaction', () => {
  const f = oneAssetSettlementFixture({
    name: 'chain record',
    symbol: 'BNREC',
  });
  const { sender, receiver } = f;
  let api: ApiPromise;
  let assetId: number;
  beforeAll(() => {
    ({ api, assetId } = f.ctx);
  });

  it('1. an asset registration: account, asset, counter and commitment as the block has them', async () => {
    // A second account of the receiver's identity, registered for the asset here.
    const keys = newDartKeys();
    try {
      await registerDartAccount(api, receiver.pair, receiver.did, keys);
      const result = await registerConfidentialAsset({
        assetId,
        did: receiver.did,
        polkadotApi: api,
        dart: createDirectDart(keys),
        submitTransaction: submitterFor(api, receiver.pair),
        persistState: () => {},
        readState: () => null,
        removeState: () => {},
      });
      const record = result.chainRecord;
      const ext = await extrinsicOf<{
        proofs: {
          account: { acct: { toHex(): string } };
          assetId: { toNumber(): number };
          counter: { toNumber(): number };
          accountStateCommitment: { toHex(): string };
        }[];
      }>(
        api,
        result,
        'PolymeshDartBpAccountBatchedAccountAssetRegistrationProof',
      );
      const [proof] = ext.proof.proofs;
      const [u] = record.updates;
      expect(ext.signer).toBe(receiver.pair.address);
      expect(record.envelope.signer).toBe(receiver.pair.address);
      expect(record.envelope.call).toBe('registerAccountAssets');
      expect(u.kind).toBe('AccountAssetRegistration');
      expect(u.nullifier).toBeNull();
      expect(u.publicAccount).toBe(proof.account.acct.toHex());
      expect(u.publicAssetId).toBe(String(proof.assetId.toNumber()));
      expect(u.publicCounter).toBe(proof.counter.toNumber());
      expect(u.proofCommitment).toBe(proof.accountStateCommitment.toHex());
      expect(u.matches).toBe(true);
      const leaf = await api.query.confidentialAssets.accountLeaves(
        u.event!.leafIndex,
      );
      expect(leaf.unwrap().toHex()).toBe(u.proofCommitment);
      expect(() => JSON.stringify(record)).not.toThrow();
    } finally {
      keys.clear();
    }
  }, 180_000);

  it('2. a mint: amount, asset, account, nullifier, root block and commitment are public', async () => {
    const result = await mintConfidentialAsset({
      did: sender.did,
      amount: 42n,
      record: f.stored(sender),
      polkadotApi: api,
      dart: createDirectDart(sender.keys),
      submitTransaction: submitterFor(api, sender.pair),
      persistState: f.persistFor(sender),
    });
    const record = result.chainRecord;
    const ext = await extrinsicOf<{
      pk: { toHex(): string };
      assetId: { toNumber(): number };
      amount: { toString(): string };
      rootBlock: { toNumber(): number };
      updatedAccountStateCommitment: { toHex(): string };
      nullifier: { toHex(): string };
    }>(api, result, 'PolymeshDartBpAssetAssetMintingProof');
    const [u] = record.updates;
    expect(ext.signer).toBe(sender.pair.address);
    expect(record.envelope.signer).toBe(sender.pair.address);
    expect(u.kind).toBe('AssetMinting');
    expect(u.publicAmount).toBe(ext.proof.amount.toString());
    expect(u.publicAmount).toBe('42');
    expect(u.publicAssetId).toBe(String(ext.proof.assetId.toNumber()));
    expect(u.publicAccount).toBe(ext.proof.pk.toHex());
    expect(u.nullifier).toBe(ext.proof.nullifier.toHex());
    expect(u.rootBlock).toBe(ext.proof.rootBlock.toNumber());
    expect(u.proofCommitment).toBe(
      ext.proof.updatedAccountStateCommitment.toHex(),
    );
    expect(u.matches).toBe(true);
    const spent =
      await api.query.confidentialAssets.accountStateCommitmentNullifiers(
        u.nullifier!,
      );
    expect(spent.isSome).toBe(true);
  }, 180_000);

  it('3. one full leg: each leg proof against the block and the leaf storage', async () => {
    const created = await f.settle(60n, 'chain record leg');
    const { settlementId } = created;
    // The creation: memo and each leg's encrypted size, as the leg storage holds them.
    expect(created.chainRecord.updates).toEqual([]);
    const leg0 = await api.query.confidentialAssets.settlementLegs(
      settlementId,
      0,
    );
    expect(created.chainRecord.details).toEqual({
      call: 'createSettlement',
      settlementId,
      memo: 'chain record leg',
      assetRootBlock: created.rootBlock,
      legs: [{ legId: 0, encryptedBytes: leg0.unwrap().length }],
    });
    const sent = await affirmSettlementSender(
      f.legParams(sender, settlementId, 60n),
    );
    await expectLegRecord(api, sent, sender.pair.address, settlementId);
    const received = await affirmSettlementReceiver(
      f.legParams(receiver, settlementId, 60n),
    );
    await expectLegRecord(api, received, receiver.pair.address, settlementId);
    // The mediator's record: no account state, its index in the leg, accept.
    const mediated = await f.mediate(settlementId, 60n);
    const m = mediated.chainRecord;
    expect(m.updates).toEqual([]);
    expect(m.details).toEqual({
      call: 'mediatorAffirmation',
      settlementId,
      legId: 0,
      accept: true,
      keyIndex: 0,
    });
    const mediatorExt = await extrinsicOf<{
      keyIndex: { toNumber(): number };
      accept: { isTrue: boolean };
    }>(api, mediated, 'PolymeshDartBpLegProofsMediatorAffirmationProof');
    expect(mediatorExt.proof.keyIndex.toNumber()).toBe(0);
    expect(mediatorExt.proof.accept.isTrue).toBe(true);
    expect(m.envelope.signer).toBe(mediatorExt.signer);
    const claimed = await claimAssets(f.legParams(receiver, settlementId));
    await expectLegRecord(api, claimed, receiver.pair.address, settlementId);
    const counter = await updateSenderCounter(
      f.legParams(sender, settlementId),
    );
    await expectLegRecord(api, counter, sender.pair.address, settlementId);
  }, 300_000);
});

describe('what an observer can read (probes)', () => {
  const f = oneAssetSettlementFixture({
    name: 'observer probe',
    symbol: 'BNINE',
    withAuditor: true,
  });
  const { sender, receiver, mediator, auditor } = f;
  let api: ApiPromise;
  let assetId: number;
  let fee: SlotMember;
  beforeAll(async () => {
    ({ api, assetId } = f.ctx);
    fee = (await takeSlot()).fee;
  });

  it('P1/P2: a leg proof and a mediator affirmation signed by a non-party are accepted', async () => {
    // The fee member's identity: how many confidential accounts it holds (expected none).
    const feeAccounts = await api.query.confidentialAssets.didAccounts.entries(
      fee.did,
    );

    const { settlementId } = await f.settle(100n, 'probe P1');
    const senderResult = await affirmSettlementSender(
      f.legParams(sender, settlementId, 100n),
    );

    // The receiver's proof, built with the receiver's keys, signed by `fee`.
    const receiverResult = await runLegStateProof('receiverAffirmation', {
      ...f.legParams(receiver, settlementId, 100n),
      submitTransaction: submitterFor(api, fee.pair),
    });
    // The state committed from the event, as for a self-signed proof.
    expect(f.stateOf(receiver)).toMatchObject({ counter: 1, pending: false });
    expect(f.stored(receiver).leafIndex).toBe(
      receiverResult.accountAssetState.leafIndex,
    );

    // The mediator's accepting affirmation, signed by `fee` too.
    const mediatorResult = await affirmSettlementMediator({
      settlementId,
      legId: 0,
      assetId: String(assetId),
      amount: 100n,
      accept: true,
      polkadotApi: api,
      dart: createDirectDart(mediator.keys),
      submitTransaction: submitterFor(api, fee.pair),
    });
    expect(await f.settlementStatus(settlementId)).toBe('Executed');

    console.log(
      `[chain record probe] P1 receiverAffirmation signed by a non-party (identity with ${feeAccounts.length} confidential accounts): accepted in block ${receiverResult.blockNumber}; receiver state committed from the event`,
    );
    console.log(
      `[chain record probe] P1 mediatorAffirmation signed by a non-party: accepted in block ${mediatorResult.blockNumber}; settlement Executed`,
    );

    const senderFee = feePaid(api, senderResult);
    const receiverFee = feePaid(api, receiverResult);
    console.log(
      `[chain record probe] P2 senderAffirmation events: ${eventNames(senderResult).join(', ')}`,
    );
    console.log(
      `[chain record probe] P2 receiverAffirmation (signed by fee) events: ${eventNames(receiverResult).join(', ')}`,
    );
    console.log(
      `[chain record probe] P2 TransactionFeePaid: sender tx who=signer ${senderFee?.who === sender.pair.address} fee=${senderFee?.actualFee} tip=${senderFee?.tip}; non-party tx who=signer ${receiverFee?.who === fee.pair.address} fee=${receiverFee?.actualFee}`,
    );
    expect(senderFee?.who).toBe(sender.pair.address);
    expect(receiverFee?.who).toBe(fee.pair.address);
    for (const r of [senderResult, receiverResult]) {
      expect(eventNames(r)).not.toContain('protocolFee.FeeCharged');
    }
  }, 300_000);

  it('P2: a mint pays the transaction fee only', async () => {
    const result = await mintConfidentialAsset({
      did: sender.did,
      amount: 5n,
      record: f.stored(sender),
      polkadotApi: api,
      dart: createDirectDart(sender.keys),
      submitTransaction: submitterFor(api, sender.pair),
      persistState: f.persistFor(sender),
    });
    const paid = feePaid(api, result);
    console.log(
      `[chain record probe] P2 mintAsset events: ${eventNames(result).join(', ')}; TransactionFeePaid who=signer ${paid?.who === sender.pair.address} fee=${paid?.actualFee}`,
    );
    expect(paid?.who).toBe(sender.pair.address);
    expect(eventNames(result)).not.toContain('protocolFee.FeeCharged');
  }, 180_000);

  it('P3: a leg’s encrypted size against the asset’s keys', async () => {
    const enc = (p: typeof sender) => publicKeysOf(p.keys).encryptionPublicKey;
    // The fixture's asset: one auditor and one mediator. Two more: one auditor; two auditors.
    const oneAuditor = await createTestAsset(api, sender.pair, {
      name: `probe 1A ${Date.now()}`,
      symbol: 'BNA',
      auditors: [enc(auditor)],
    });
    const twoAuditors = await createTestAsset(api, sender.pair, {
      name: `probe 2A ${Date.now()}`,
      symbol: 'BNB',
      auditors: [enc(auditor), enc(sender)],
    });

    const legSize = async (forAsset: number, amount: bigint) => {
      const { state: assetState } = await readAssetState(api, forAsset);
      const senderKeys = sender.keys.publicKeys();
      const receiverKeys = receiver.keys.publicKeys();
      try {
        const { settlementId } = await createSettlement({
          legs: [
            {
              amount,
              senderPublicKeys: senderKeys,
              receiverPublicKeys: receiverKeys,
              assetState,
            },
          ],
          memo: 'probe P3',
          polkadotApi: api,
          dart: createDirectDart(sender.keys),
          submitTransaction: submitterFor(api, sender.pair),
        });
        const leg = await api.query.confidentialAssets.settlementLegs(
          settlementId,
          0,
        );
        return leg.unwrap().length;
      } finally {
        assetState.free();
        senderKeys.free();
        receiverKeys.free();
      }
    };

    const sizes = {
      oneAuditor: await legSize(oneAuditor, 7n),
      oneAuditorOtherAmount: await legSize(oneAuditor, 999_999n),
      twoAuditors: await legSize(twoAuditors, 7n),
      auditorAndMediator: await legSize(assetId, 7n),
    };
    console.log(
      `[chain record probe] P3 settlementLegs bytes: 1 auditor ${sizes.oneAuditor} (amount 999999: ${sizes.oneAuditorOtherAmount}); 2 auditors ${sizes.twoAuditors}; 1 auditor + 1 mediator ${sizes.auditorAndMediator}`,
    );
    // The amount does not change the size.
    expect(sizes.oneAuditorOtherAmount).toBe(sizes.oneAuditor);
  }, 300_000);

  it('P4: the signer’s identity is public storage', async () => {
    const record = await api.query.identity.keyRecords(sender.pair.address);
    expect(record.isSome).toBe(true);
    const keyRecord = record.unwrap();
    const did = keyRecord.isPrimaryKey
      ? keyRecord.asPrimaryKey.toHex()
      : keyRecord.isSecondaryKey
        ? keyRecord.asSecondaryKey.toHex()
        : null;
    console.log(
      `[chain record probe] P4 identity.keyRecords(signer): ${keyRecord.type} -> DID matches the signer's identity: ${did === sender.did}`,
    );
    expect(did).toBe(sender.did);
  }, 60_000);
});
