/**
 * Tells a local development chain from a public one, for the guided demo's gate. Production
 * code: it reads the chain and decides; it holds no signer and no key.
 *
 * The demo signs with development accounts whose keys are public, so it runs only when every
 * check passes (`decideDemoGate`). The public networks are refused by genesis hash before
 * anything else about the chain is looked at; the dev chain's own genesis hash depends on the
 * node image, so it is detected (chain type and runtime), not listed.
 */

import type { ApiPromise } from '@polkadot/api';

/**
 * The public networks' genesis hashes (read from their RPC nodes on 2026-12-11; the same values
 * as `NETWORK_CHAIN_ID` in polymesh-subquery's docker-compose.yml).
 */
export const PUBLIC_GENESIS_HASHES: Readonly<Record<string, string>> = {
  testnet: '0x2ace05e703aa50b48c0ccccfc8b424f7aab9a1e2c424ed12e45d20b1e8ffd0d6',
  mainnet: '0x6fbd74e5e1d0a61d52ccfe9d4adaed16dd3a7caa37c6bc4d0c2fa12e8b2f4063',
};

/** The well-known development account `//Alice` (SS58, generic prefix): an address, not a key. */
export const DEV_ALICE_ADDRESS =
  '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

export interface ChainKind {
  /** `system_chainType`: `Development`, `Local` or `Live`. */
  chainType: string;
  /** The runtime's `specName`, e.g. `polymesh_dev`. */
  specName: string;
  genesisHash: string;
}

/** What `api` says about its chain. */
export async function readChainKind(api: ApiPromise): Promise<ChainKind> {
  const chainType = await api.rpc.system.chainType();
  return {
    chainType: chainType.toString(),
    specName: api.runtimeVersion.specName.toString(),
    genesisHash: api.genesisHash.toHex(),
  };
}

/** Whether `//Alice` has an identity on this chain (`identity.keyRecords`). */
export async function readAliceHasIdentity(api: ApiPromise): Promise<boolean> {
  const record = await api.query.identity.keyRecords(DEV_ALICE_ADDRESS);
  return record.isSome;
}

export type DemoGateReason =
  | 'not-dev-build'
  | 'public-network'
  | 'not-development-chain'
  | 'not-dev-runtime'
  | 'not-local-node'
  | 'no-alice';

export type DemoGate = { ok: true } | { ok: false; reason: DemoGateReason };

export interface DemoGateFacts extends ChainKind {
  /** The demo's code is in this build (`loadDemo !== null`). */
  devBuild: boolean;
  /** The node URL the app is connected to. */
  nodeUrl: string;
  aliceHasIdentity: boolean;
}

const LOCAL_HOSTS: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '[::1]',
]);

/** True when `url`'s host is the loopback interface. */
export function isLocalNodeUrl(url: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** The demo gate. Checked in this order; the first failure is the reason. */
export function decideDemoGate(facts: DemoGateFacts): DemoGate {
  if (!facts.devBuild) return { ok: false, reason: 'not-dev-build' };
  const genesis = facts.genesisHash.toLowerCase();
  if (Object.values(PUBLIC_GENESIS_HASHES).includes(genesis)) {
    return { ok: false, reason: 'public-network' };
  }
  if (facts.chainType !== 'Development') {
    return { ok: false, reason: 'not-development-chain' };
  }
  if (facts.specName !== 'polymesh_dev') {
    return { ok: false, reason: 'not-dev-runtime' };
  }
  if (!isLocalNodeUrl(facts.nodeUrl)) {
    return { ok: false, reason: 'not-local-node' };
  }
  if (!facts.aliceHasIdentity) return { ok: false, reason: 'no-alice' };
  return { ok: true };
}

/** Reads every fact of the gate from `api` and decides. Never throws: a read error closes it. */
export async function readDemoGate(
  api: ApiPromise,
  { devBuild, nodeUrl }: { devBuild: boolean; nodeUrl: string },
): Promise<DemoGate> {
  if (!devBuild) return { ok: false, reason: 'not-dev-build' };
  try {
    const kind = await readChainKind(api);
    // The public networks are refused before anything else is read from them.
    const early = decideDemoGate({
      ...kind,
      devBuild,
      nodeUrl,
      aliceHasIdentity: true,
    });
    if (!early.ok) return early;
    return decideDemoGate({
      ...kind,
      devBuild,
      nodeUrl,
      aliceHasIdentity: await readAliceHasIdentity(api),
    });
  } catch (e) {
    console.warn('[Demo] could not read the chain kind:', e);
    return { ok: false, reason: 'not-development-chain' };
  }
}
