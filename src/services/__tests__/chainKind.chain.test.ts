// Integration test against the local dev chain (CHAIN_TEST_NODE_URL). Run with
// `pnpm test:chain`. Reads only; no test connects to a public network.
import { CHAIN_TEST_NODE_URL, connectDevChain } from '@/test/chain';
import type { ApiPromise } from '@polkadot/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readChainKind, readDemoGate } from '../chainKind';

describe('the chain kind of the dev chain', () => {
  let api: ApiPromise;
  beforeAll(async () => {
    api = await connectDevChain();
  });
  afterAll(async () => {
    await api?.disconnect();
  });

  it('is a development chain with the dev runtime', async () => {
    const kind = await readChainKind(api);
    expect(kind.chainType).toBe('Development');
    expect(kind.specName).toBe('polymesh_dev');
    expect(kind.genesisHash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it('opens the demo gate', async () => {
    expect(
      await readDemoGate(api, { devBuild: true, nodeUrl: CHAIN_TEST_NODE_URL }),
    ).toEqual({ ok: true });
    expect(
      await readDemoGate(api, {
        devBuild: false,
        nodeUrl: CHAIN_TEST_NODE_URL,
      }),
    ).toEqual({ ok: false, reason: 'not-dev-build' });
  });
});
