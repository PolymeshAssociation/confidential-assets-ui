import { describe, expect, it } from 'vitest';
import type { DemoGateFacts } from '../chainKind';
import {
  PUBLIC_GENESIS_HASHES,
  decideDemoGate,
  isLocalNodeUrl,
} from '../chainKind';

// The facts of the three kinds of node (local dev, testnet, mainnet), read on 2026-12-11.
const LOCAL_DEV: DemoGateFacts = {
  chainType: 'Development',
  specName: 'polymesh_dev',
  genesisHash:
    '0x3872ed20f3982ab7100fb56f4ead178852545a1520723d9a0381686a7e0618a5',
  devBuild: true,
  nodeUrl: 'ws://localhost:9944',
  aliceHasIdentity: true,
};
const TESTNET: DemoGateFacts = {
  ...LOCAL_DEV,
  chainType: 'Live',
  specName: 'polymesh_testnet',
  genesisHash: PUBLIC_GENESIS_HASHES.testnet,
  nodeUrl: 'wss://testnet-rpc.polymesh.live',
};
const MAINNET: DemoGateFacts = {
  ...LOCAL_DEV,
  chainType: 'Live',
  specName: 'polymesh_mainnet',
  genesisHash: PUBLIC_GENESIS_HASHES.mainnet,
  nodeUrl: 'wss://mainnet-rpc.polymesh.network',
};

describe('decideDemoGate', () => {
  it('opens on the local development chain', () => {
    expect(decideDemoGate(LOCAL_DEV)).toEqual({ ok: true });
  });

  it('refuses the public networks', () => {
    expect(decideDemoGate(TESTNET)).toEqual({
      ok: false,
      reason: 'public-network',
    });
    expect(decideDemoGate(MAINNET)).toEqual({
      ok: false,
      reason: 'public-network',
    });
  });

  it('refuses both public hashes even if the node claims to be a local dev chain', () => {
    for (const genesisHash of Object.values(PUBLIC_GENESIS_HASHES)) {
      expect(
        decideDemoGate({
          ...LOCAL_DEV,
          genesisHash: genesisHash.toUpperCase().replace('0X', '0x'),
        }),
      ).toEqual({ ok: false, reason: 'public-network' });
    }
  });

  it('checks each reason in order', () => {
    const all: DemoGateFacts = {
      ...TESTNET,
      devBuild: false,
      aliceHasIdentity: false,
    };
    const steps: [Partial<DemoGateFacts>, string][] = [
      [{}, 'not-dev-build'],
      [{ devBuild: true }, 'public-network'],
      [{ genesisHash: '0x' + '12'.repeat(32) }, 'not-development-chain'],
      [{ chainType: 'Development' }, 'not-dev-runtime'],
      [{ specName: 'polymesh_dev' }, 'not-local-node'],
      [{ nodeUrl: 'ws://127.0.0.1:9944' }, 'no-alice'],
    ];
    let facts = all;
    for (const [change, reason] of steps) {
      facts = { ...facts, ...change };
      expect(decideDemoGate(facts)).toEqual({ ok: false, reason });
    }
    expect(decideDemoGate({ ...facts, aliceHasIdentity: true })).toEqual({
      ok: true,
    });
  });

  it('takes only the loopback interface as local', () => {
    expect(isLocalNodeUrl('ws://localhost:9944')).toBe(true);
    expect(isLocalNodeUrl('ws://127.0.0.1:9944')).toBe(true);
    expect(isLocalNodeUrl('ws://[::1]:9944')).toBe(true);
    expect(isLocalNodeUrl('ws://192.168.1.2:9944')).toBe(false);
    expect(isLocalNodeUrl('wss://localhost.example.com')).toBe(false);
    expect(isLocalNodeUrl('not a url')).toBe(false);
  });
});
