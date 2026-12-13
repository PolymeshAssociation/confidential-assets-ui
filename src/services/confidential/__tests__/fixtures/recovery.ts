/**
 * The history both recovery chain tests build before any assertion (stateRecovery*.chain.test.ts):
 * the one-asset fixture (the sender registered and minted `MINTED`, the receiver registered),
 * then a mint of 23, a settlement of 5 carried through (sender, receiver and mediator affirm,
 * the receiver claims, the sender updates its counter), an instant settlement of 2, and a
 * settlement of 3 that only the sender has affirmed. `expected` holds both parties' records
 * after it.
 *
 * Call it inside the file's `describe`: it registers that describe's `beforeAll` hooks.
 */

import { readAssetState } from '@/dev/chain/assets';
import { connectDevChain, submitterFor } from '@/test/chain';
import { publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import { beforeAll } from 'vitest';
import { createDirectDart } from '../../dartDirect';
import {
  readFinalizedBlock,
  waitForFinalizedBlock,
} from '../../finalizedBlock';
import { restoreAccountAssetState } from '../../helpers';
import { mintConfidentialAsset } from '../../mintAsset';
import {
  affirmSettlementReceiver,
  affirmSettlementSender,
  claimAssets,
  executeInstantSettlement,
  updateSenderCounter,
} from '../../settlement';
import { resolveAccountStates } from '../../stateHealth';
import type {
  RecoverAccountStateParams,
  RecoveryFinding,
} from '../../stateRecovery';
import { applyRecovery, recoverAccountState } from '../../stateRecovery';
import type { Party } from './oneAssetSettlement';
import { oneAssetSettlementFixture } from './oneAssetSettlement';

export function recoveryFixture(options: { name: string; symbol: string }) {
  const marks = { startBlock: 0, historyEndBlock: 0 };
  // Registered before the fixture's own hook: the block before anything of this file.
  beforeAll(async () => {
    const api = await connectDevChain();
    try {
      marks.startBlock = (await api.rpc.chain.getHeader()).number.toNumber();
    } finally {
      await api.disconnect();
    }
  });
  const f = oneAssetSettlementFixture(options);
  const { sender, receiver, mediator, stored, persistFor, legParams } = f;
  const refs = { five: '', instant: '', three: '' };
  const expected = {} as Record<'sender' | 'receiver', AccountAssetStateRecord>;

  const accountOf = (p: Party) => publicKeysOf(p.keys).accountPublicKey;
  const mint = (p: Party, amount: bigint) =>
    mintConfidentialAsset({
      did: p.did,
      amount,
      record: stored(p),
      polkadotApi: f.ctx.api,
      dart: createDirectDart(p.keys),
      submitTransaction: submitterFor(f.ctx.api, p.pair),
      persistState: persistFor(p),
    });

  /** An instant settlement of `amount` from the sender to the receiver, signed by the sender. */
  const instant = async (amount: bigint) => {
    const { api, assetId } = f.ctx;
    const { state: assetState } = await readAssetState(api, assetId);
    const senderKeys = sender.keys.publicKeys();
    const receiverKeys = receiver.keys.publicKeys();
    const parties = [sender, receiver, mediator];
    const partyOf = (account: string) => {
      const p = parties.find((q) => accountOf(q) === account.toLowerCase());
      if (!p) throw new Error(`no party for ${account}`);
      return p;
    };
    try {
      return await executeInstantSettlement({
        legs: [
          {
            amount,
            senderPublicKeys: senderKeys,
            receiverPublicKeys: receiverKeys,
            assetState,
            mediatorAccountKeys: [accountOf(mediator)],
          },
        ],
        memo: 'instant',
        submitter: sender.pair.address,
        polkadotApi: api,
        dart: createDirectDart(sender.keys),
        withKeys: (account, op) => op(createDirectDart(partyOf(account).keys)),
        submitTransaction: submitterFor(api, sender.pair),
        readState: (account, asset) =>
          partyOf(account).store.get(asset) ?? null,
        persistState: (record) =>
          partyOf(record.accountPublicKey).store.set(record.assetId, record),
      });
    } finally {
      senderKeys.free();
      receiverKeys.free();
      assetState.free();
    }
  };

  beforeAll(async () => {
    const { api } = f.ctx;
    await mint(sender, 23n);

    refs.five = (await f.settle(5n, 'five')).settlementId;
    await affirmSettlementSender(legParams(sender, refs.five, 5n));
    await affirmSettlementReceiver(legParams(receiver, refs.five, 5n));
    await f.mediate(refs.five, 5n);
    await claimAssets(legParams(receiver, refs.five, 5n));
    await updateSenderCounter(legParams(sender, refs.five, 5n));

    refs.instant = (await instant(2n)).settlementId;

    refs.three = (await f.settle(3n, 'three')).settlementId;
    await affirmSettlementSender(legParams(sender, refs.three, 3n));

    // Everything above is final before any recovery reads at the finalized block.
    const best = (await api.rpc.chain.getHeader()).number.toNumber();
    await waitForFinalizedBlock(api, best);
    marks.historyEndBlock = best;
    expected.sender = stored(sender);
    expected.receiver = stored(receiver);
  }, 900_000);

  /** What a record's state is, for comparison. */
  const facts = (record: AccountAssetStateRecord) => {
    const state = restoreAccountAssetState(record.stateBytes);
    try {
      return {
        commitment: state.commitment(),
        balance: state.balance(),
        counter: state.counter(),
        leafIndex: state.leafIndex(),
        pending: state.hasPendingState(),
      };
    } finally {
      state.free();
    }
  };

  /** `recoverAccountState` for `p`, on its own store, with `resolveAccountStates` on that store. */
  const recover = (
    p: Party,
    opts: Partial<RecoverAccountStateParams> &
      Pick<RecoverAccountStateParams, 'indexer'>,
  ) => {
    const readState = (_account: string, asset: string) =>
      p.store.get(asset) ?? null;
    return recoverAccountState({
      polkadotApi: f.ctx.api,
      dart: createDirectDart(p.keys),
      genesisHash: f.ctx.api.genesisHash.toHex(),
      accountPublicKey: accountOf(p),
      assetId: String(f.ctx.assetId),
      mode: 'recover',
      readState,
      loadLeaf: () => null,
      saveLeaf: () => {},
      resolve: (args) =>
        resolveAccountStates({
          ...args,
          listStates: () => [...p.store.values()],
          readState,
          persistState: persistFor(p),
          removeState: (_account, asset) => {
            p.store.delete(asset);
          },
        }),
      ...opts,
    });
  };

  const apply = (
    p: Party,
    finding: RecoveryFinding,
    opts: { mode?: 'recover' | 'verify'; confirmed?: boolean } = {},
  ) => {
    if (finding.kind !== 'found') {
      throw new Error(
        `recovery: ${JSON.stringify({ ...finding, progress: undefined })}`,
      );
    }
    return applyRecovery({
      finding,
      accountPublicKey: accountOf(p),
      assetId: String(f.ctx.assetId),
      mode: opts.mode ?? 'recover',
      confirmed: opts.confirmed,
      readState: (_account, asset) => p.store.get(asset) ?? null,
      persistState: persistFor(p),
    });
  };

  /** The chain's leaf at `leafIndex` and whether `nullifier` is spent, at the finalized head. */
  const onChain = async (record: AccountAssetStateRecord) => {
    const { api } = f.ctx;
    const finalized = await readFinalizedBlock(api);
    const { queryNullifiersSpent } = await import('../../nullifierSpent');
    const state = restoreAccountAssetState(record.stateBytes);
    try {
      const at = await api.at(finalized.hash);
      const leaf = await at.query.confidentialAssets.accountLeaves(
        state.leafIndex()!,
      );
      const spent = await queryNullifiersSpent({
        polkadotApi: api,
        nullifiers: [state.nullifier()],
        at: finalized.hash,
      });
      return {
        leaf: leaf.isSome ? leaf.unwrap().toHex() : null,
        commitment: state.commitment(),
        spent: spent.get(state.nullifier()),
      };
    } finally {
      state.free();
    }
  };

  return {
    ...f,
    marks,
    refs,
    expected,
    accountOf,
    mint,
    facts,
    recover,
    apply,
    onChain,
  };
}
