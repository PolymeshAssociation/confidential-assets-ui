// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// Instant affirmations and reverts by both parties (split from instantAndRevert.chain.test.ts).
// An issuer (the sender) creates an asset with one mediator, so "every other party, mediators
// included" is exercised, and mints to its own account (fixtures/oneAssetSettlement.ts).
// Each party's account and identity are found from its encryption key, and a state spent on
// another device is refused with NullifierAlreadyUsed and flagged stale; the state check keeps
// it stale when the other device's update differs, and restores it when the other device made
// the same update.
import { findAccountStateUpdated } from '@/services/transaction/events';
import type { TransactionResult } from '@/services/transaction/types';
import { newDartKeys, sendAs, waitForFinalized } from '@/test/chain';
import { publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import { readAccountLeafPathInputs } from '@/utils/curveTreeQueries';
import type { ApiPromise } from '@polkadot/api';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDirectDart } from '../dartDirect';
import {
  readStoredState,
  restoreAccountAssetState,
  stateRecord,
} from '../helpers';
import {
  LegProofRefusedError,
  affirmSettlementReceiver,
  affirmSettlementSender,
  queryPartyAccount,
  revertReceiverAffirmation,
  revertSenderAffirmation,
} from '../settlement';
import {
  legCheck,
  legRef,
  queryEncryptedLegBytes,
} from '../settlement/settlementHelpers';
import { stateAfterProof } from '../stateAfterProof';
import { StateStaleError } from '../stateErrors';
import { resolveAccountStates } from '../stateHealth';
import type { Party } from './fixtures/oneAssetSettlement';
import { oneAssetSettlementFixture } from './fixtures/oneAssetSettlement';

describe('party lookup and a spent state on the dev chain', () => {
  const f = oneAssetSettlementFixture({
    name: 'stale test',
    symbol: 'BTHREES',
  });
  const { sender, receiver } = f;
  const { persistFor, stored, stateOf, stateOfRecord, legParams } = f;
  const { settlementStatus } = f;
  let api: ApiPromise;
  let assetId: number;
  beforeAll(() => {
    ({ api, assetId } = f.ctx);
  });
  const settle = async (amount: bigint, memo: string) =>
    (await f.settle(amount, memo)).settlementId;

  it("finds each party's account and identity from its encryption key", async () => {
    for (const p of [receiver, sender]) {
      const { accountPublicKey, encryptionPublicKey } = publicKeysOf(p.keys);
      await expect(
        queryPartyAccount(api, encryptionPublicKey),
      ).resolves.toEqual({
        encryptionKey: encryptionPublicKey,
        accountPublicKey,
        did: p.did,
      });
    }
    const stranger = newDartKeys();
    try {
      const { encryptionPublicKey } = publicKeysOf(stranger);
      await expect(
        queryPartyAccount(api, encryptionPublicKey),
      ).resolves.toEqual({
        encryptionKey: encryptionPublicKey,
        accountPublicKey: null,
        did: null,
      });
    } finally {
      stranger.clear();
    }
  }, 60_000);

  /**
   * Two devices hold the same state of `p`: the other device holds `p.store`, this one a copy.
   * The other device proves `kind` on `otherId` (built here as the services build it); this
   * device runs `affirm` on `id` from the copy. The other device's transaction is sent, and
   * finalized, from inside this device's submitter: after this device's state check passed and
   * its proof was built, and before its transaction is sent. So the chain always records the
   * other device's update first, and this device's refusal is always seen in a block that isn't
   * finalized yet (its update is shelved). The other device's update is committed to `p.store`.
   */
  const spendOnTwoDevices = async (
    p: Party,
    kind: 'senderAffirmation' | 'receiverAffirmation',
    other: { settlementId: string; amount: bigint },
    affirm: (params: ReturnType<typeof legParams>) => Promise<unknown>,
    mine: { settlementId: string; amount: bigint },
  ) => {
    const backup = stored(p);
    const device = new Map<string, AccountAssetStateRecord>([
      [backup.assetId, backup],
    ]);
    const persist = (record: AccountAssetStateRecord) => {
      device.set(record.assetId, record);
    };
    const dart = createDirectDart(p.keys);
    let state = restoreAccountAssetState(backup.stateBytes);
    try {
      const currentLeafIndex = state.leafIndex();
      if (currentLeafIndex === undefined) throw new Error('no leaf index');
      const { pathBytes } = await dart.accountLeafPath(
        await readAccountLeafPathInputs({ currentLeafIndex, polkadotApi: api }),
      );
      const built = await dart.legStateProof({
        kind,
        stateBytes: state.toBytes(),
        pathBytes,
        legRef: legRef(other.settlementId, 0),
        legBytes: await queryEncryptedLegBytes(api, other.settlementId, 0),
        check: legCheck(assetId, other.amount),
      });
      state = stateAfterProof(state, built.stateBytes);
      const otherTx =
        kind === 'senderAffirmation'
          ? api.tx.confidentialAssets.senderAffirmation(built.proofHex)
          : api.tx.confidentialAssets.receiverAffirmation(built.proofHex);

      const params = legParams(p, mine.settlementId, mine.amount);
      params.record = backup;
      params.persistState = persist;
      const submit = params.submitTransaction;
      let otherResult: TransactionResult | undefined;
      params.submitTransaction = async (args) => {
        // Finalized, as 19d4884 designed it: the other device's update is settled before this
        // device's transaction is sent, so the later finality wait and state check see a
        // settled order. (Inclusion alone would also put it on chain first.)
        otherResult = await sendAs(
          api,
          p.pair,
          otherTx,
          undefined,
          'finalized',
        );
        return submit(args);
      };
      const err = await affirm(params).catch((e: unknown) => e);
      const best = (await api.rpc.chain.getHeader()).number.toNumber();

      // The other device commits its update, as its service would.
      if (!otherResult)
        throw new Error("the other device's update wasn't sent");
      const { leafIndex, commitment } = findAccountStateUpdated(
        otherResult.events,
        api,
      );
      state.commitPendingState(leafIndex, commitment);
      persistFor(p)(stateRecord(backup, state));

      return { err, params, device, persist, backup, commitment, best };
    } finally {
      state.free();
    }
  };

  /** This device's refusal: NullifierAlreadyUsed, the state flagged stale, one update shelved. */
  const expectSpentElsewhere = (
    err: unknown,
    flagged: AccountAssetStateRecord | undefined,
  ) => {
    expect(err).toBeInstanceOf(LegProofRefusedError);
    expect((err as LegProofRefusedError).dispatchError).toBe(
      'NullifierAlreadyUsed',
    );
    expect(flagged?.stale).toBe(true);
    expect(flagged?.pendingUnknown).toBeUndefined();
    expect(stateOfRecord(flagged!).pending).toBe(false);
    expect(readStoredState(flagged!).status).toBe('stale');
    expect(flagged?.shelved).toHaveLength(1);
    return flagged!.shelved![0];
  };

  const resolveDevice = async (
    device: Map<string, AccountAssetStateRecord>,
    persist: (record: AccountAssetStateRecord) => void,
    accountPublicKey: string,
  ) => {
    const reports = await resolveAccountStates({
      polkadotApi: api,
      accountPublicKey,
      listStates: () => [...device.values()],
      readState: (_pk, id) => device.get(id) ?? null,
      persistState: persist,
      removeState: (_pk, id) => {
        device.delete(id);
      },
    });
    return reports.find((r) => r.assetId === String(assetId));
  };

  it('NullifierAlreadyUsed flags the state stale when the other device made a different update', async () => {
    const first = await settle(11n, 'spent elsewhere (sender)');
    const second = await settle(12n, 'spent state (sender)');
    const before = stateOf(sender);

    // The other device affirms 11 as the sender; this device affirms 12 from the same state.
    // The two new states differ (balance and counter), so their commitments differ.
    const { err, params, device, persist, backup, commitment, best } =
      await spendOnTwoDevices(
        sender,
        'senderAffirmation',
        { settlementId: first, amount: 11n },
        affirmSettlementSender,
        { settlementId: second, amount: 12n },
      );
    expect(params.sent).toBe(1);
    const shelvedUpdate = expectSpentElsewhere(err, device.get(backup.assetId));
    expect(shelvedUpdate.commitment).not.toBe(commitment);

    // No second proof (or fee) on the flagged state.
    const again = legParams(sender, second, 12n);
    again.record = device.get(backup.assetId)!;
    again.persistState = persist;
    await expect(affirmSettlementSender(again)).rejects.toBeInstanceOf(
      StateStaleError,
    );
    expect(again.sent).toBe(0);

    // Once the refusal's block is final, the state check finds the shelved update isn't on
    // chain and the nullifier is spent: the state stays stale (rule A4), for a resync.
    await waitForFinalized(api, best);
    const report = await resolveDevice(
      device,
      persist,
      backup.accountPublicKey,
    );
    console.log(
      `[spent elsewhere, different update] outcome: ${report?.status}`,
    );
    expect(report?.status).toBe('stale');
    expect(device.get(backup.assetId)?.stale).toBe(true);

    // Clean up on the other device: the sender's revert rejects the first settlement.
    await revertSenderAffirmation(legParams(sender, first, 11n));
    expect(stateOf(sender)).toEqual(before);
    expect(await settlementStatus(first)).toBe('Finalized');
  }, 300_000);

  it('NullifierAlreadyUsed heals when the other device made the same update', async () => {
    const first = await settle(7n, 'spent elsewhere (receiver)');
    const second = await settle(8n, 'spent state (receiver)');

    // The other device affirms the first settlement as the receiver; this device affirms the
    // second from the same state. A receiver affirmation only moves the state forward (no
    // balance change), so both give the same new state and the same commitment.
    const { err, params, device, persist, backup, commitment, best } =
      await spendOnTwoDevices(
        receiver,
        'receiverAffirmation',
        { settlementId: first, amount: 7n },
        affirmSettlementReceiver,
        { settlementId: second, amount: 8n },
      );
    expect(params.sent).toBe(1);
    const shelvedUpdate = expectSpentElsewhere(err, device.get(backup.assetId));
    expect(shelvedUpdate.kind).toBe('ReceiverAffirmation');
    expect(shelvedUpdate.commitment).toBe(commitment);

    // Once the refusal's block is final, the state check finds the shelved update's commitment
    // on chain (the other device's) and restores it (rule A2): this device holds the chain's
    // state again.
    await waitForFinalized(api, best);
    const report = await resolveDevice(
      device,
      persist,
      backup.accountPublicKey,
    );
    console.log(
      `[spent elsewhere, same update] outcome: ${report?.status}/${report?.resolution}`,
    );
    expect(report).toMatchObject({
      status: 'current',
      resolution: 'restoredAndCommitted',
    });
    expect(report?.record?.leafIndex).toBe(stored(receiver).leafIndex);
    expect(report?.record?.stale).toBeUndefined();
    expect(stateOfRecord(report!.record!)).toEqual(stateOf(receiver));

    // Clean up on the other device: the receiver's revert rejects the first settlement.
    await revertReceiverAffirmation(legParams(receiver, first, 7n));
    expect(stateOf(receiver).counter).toBe(0);
  }, 300_000);
});
