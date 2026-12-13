// Integration test against the local dev chain (CHAIN_TEST_NODE_URL) and, when it answers, the
// local SubQuery indexer (CHAIN_TEST_INDEXER_URL). Run with `pnpm test:chain`.
//
// The observer view's keyless reads: the tree sizes match direct storage reads, the account
// tree grows with each state update, and the indexer's transfer list holds this file's transfer
// with the same encrypted leg bytes as the chain.
import { indexerForChain, waitForIndexerAtHead } from '@/test/chain/indexer';
import type { ApiPromise } from '@polkadot/api';
import { u8aToHex } from '@polkadot/util';
import { beforeAll, describe, expect, it } from 'vitest';
import { fetchSettlements } from '../../indexer';
import { legBytesFromIndexerHex } from '../indexerLegBytes';
import { readTreeSizes } from '../observer';
import { affirmSettlementSender } from '../settlement';
import { oneAssetSettlementFixture } from './fixtures/oneAssetSettlement';

describe('the observer reads', () => {
  const f = oneAssetSettlementFixture({
    name: 'observer test',
    symbol: 'BOBS',
  });
  let api: ApiPromise;
  let settlementId: string;
  beforeAll(() => {
    ({ api } = f.ctx);
  });

  it('reads the tree sizes at the finalized block, as storage holds them', async () => {
    const sizes = await readTreeSizes(api);
    const hash = await api.rpc.chain.getBlockHash(sizes.atBlock);
    const at = await api.at(hash);
    const q = at.query.confidentialAssets;
    expect(sizes.account.leaves).toBe(
      (await q.nextAccountLeafIndex()).toString(),
    );
    expect(sizes.account.lastCommittedLeaf).toBe(
      (await q.lastCommittedAccountLeafIndex()).toString(),
    );
    expect(sizes.account.height).toBe(
      (await q.accountCurveTreeHeight()).toNumber(),
    );
    expect(sizes.account.lastUpdateBlock).toBe(
      (await q.accountCurveTreeLastUpdate()).blockNumber.toNumber(),
    );
    expect(sizes.asset.assets).toBe((await q.nextAssetId()).toNumber());
    expect(sizes.asset.assets).toBeGreaterThan(f.ctx.assetId);
    expect(sizes.asset.height).toBe(
      (await q.assetCurveTreeHeight()).toNumber(),
    );
    expect(sizes.asset.lastUpdateBlock).toBe(
      (await q.assetCurveTreeLastUpdate()).blockNumber.toNumber(),
    );
  }, 60_000);

  it('counts one more account leaf for each state update', async () => {
    ({ settlementId } = await f.settle(40n, 'observer'));
    const before = BigInt((await readTreeSizes(api)).account.leaves);
    // The sender's affirmation updates one state and waits for finality.
    await affirmSettlementSender(f.legParams(f.sender, settlementId, 40n));
    const after = BigInt((await readTreeSizes(api)).account.leaves);
    // Other files may add leaves at the same time: at least one more.
    expect(after - before).toBeGreaterThanOrEqual(1n);
  }, 180_000);

  it("lists this file's transfer from the indexer with the chain's leg bytes", async () => {
    const client = await indexerForChain(api);
    if (!client) return;
    await waitForIndexerAtHead(client, api);
    const { rows, totalCount } = await fetchSettlements(client, {
      status: 'Pending',
      first: 100,
    });
    expect(totalCount).toBeGreaterThan(0);
    const row = rows.find((r) => r.settlementId === settlementId);
    expect(row).toBeDefined();
    expect(row!.memo).toBe('observer');
    expect(row!.legCount).toBe(1);
    const chainLeg = await api.query.confidentialAssets.settlementLegs(
      settlementId,
      0,
    );
    expect(u8aToHex(legBytesFromIndexerHex(row!.legs[0].encryptedData))).toBe(
      u8aToHex(chainLeg.unwrap().toU8a()),
    );
  }, 120_000);
});
