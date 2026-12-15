// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// A transfer to yourself: one leg whose sender and receiver are the same account. dart-wasm
// 1.0.0-beta.1 refused to build its settlement proof ("Same sender and receiver not allowed");
// beta.2 builds it, and the chain (Polymesh v8.2.1) refuses it as InvalidProof. The app refuses
// such a leg before building anything (`buildLegInput`, `SELF_TRANSFER_REFUSED`, and every
// transfer form). This test calls `createSettlement` directly, past that check, to pin the
// chain's answer: if it ever passes, the chain accepts transfers to yourself and the app's
// refusal can be revisited.
import { readAssetState } from '@/dev/chain/assets';
import { submitterFor } from '@/test/chain';
import type { ApiPromise } from '@polkadot/api';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDirectDart } from '../dartDirect';
import { createSettlement } from '../settlement';
import { oneAssetSettlementFixture } from './fixtures/oneAssetSettlement';

describe('a transfer to yourself on the dev chain', () => {
  const f = oneAssetSettlementFixture({
    name: 'self transfer test',
    symbol: 'ASELF',
  });
  const { sender } = f;
  let api: ApiPromise;
  beforeAll(() => {
    ({ api } = f.ctx);
  });

  it('is refused by the chain when it is created', async () => {
    const { state: assetState } = await readAssetState(api, f.ctx.assetId);
    const keys = sender.keys.publicKeys();
    const same = sender.keys.publicKeys();
    try {
      await expect(
        createSettlement({
          legs: [
            {
              amount: 100n,
              senderPublicKeys: keys,
              receiverPublicKeys: same,
              assetState,
            },
          ],
          memo: 'to myself',
          polkadotApi: api,
          dart: createDirectDart(sender.keys),
          submitTransaction: submitterFor(api, sender.pair),
        }),
      ).rejects.toThrow(/confidentialAssets\.InvalidProof/);
    } finally {
      assetState.free();
      keys.free();
      same.free();
    }
  }, 300_000);
});
