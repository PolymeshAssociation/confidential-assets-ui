/**
 * The setup shared by the state-health chain tests (stateHealth*.chain.test.ts): an issuer
 * from this file's pool slot with new DART keys and an asset (`setupTestIssuer`), registered
 * for the asset and holding 100, with its records in memory. No indexer is involved.
 *
 * Call it inside the file's `describe`: it registers that describe's `beforeAll`/`afterAll`.
 * The helpers it returns read `ctx`, which `beforeAll` fills in.
 */

import { savedBalanceOf } from '@/dev/chain/assets';
import type { TestIssuer } from '@/test/chain';
import {
  connectDevChain,
  setupTestIssuer,
  submitterFor,
  takeSlot,
} from '@/test/chain';
import { publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import { afterAll, beforeAll } from 'vitest';
import { createDirectDart } from '../../dartDirect';
import { mintConfidentialAsset } from '../../mintAsset';
import { registerConfidentialAsset } from '../../registerAsset';
import type { ResolveAccountStatesParams } from '../../stateHealth';
import { resolveAccountStates } from '../../stateHealth';

export type Submitter = ReturnType<typeof submitterFor>;

/** In-memory storage of one account's records, keyed by asset ID. */
export function memoryStore() {
  const store = new Map<string, AccountAssetStateRecord>();
  const history: AccountAssetStateRecord[] = [];
  return {
    store,
    history,
    persistState: (record: AccountAssetStateRecord) => {
      history.push(record);
      store.set(record.assetId, record);
    },
    listStates: () => [...store.values()],
    readState: (_pk: string, assetId: string) => store.get(assetId) ?? null,
    removeState: (_pk: string, assetId: string) => {
      store.delete(assetId);
    },
  };
}

export function stateHealthFixture(assetName: string) {
  const ctx = {} as {
    api: ApiPromise;
    issuer: TestIssuer;
    pk: string;
    assetId: number;
  };
  const mem = memoryStore();
  const resolveParams = (): ResolveAccountStatesParams => ({
    polkadotApi: ctx.api,
    accountPublicKey: ctx.pk,
    listStates: mem.listStates,
    readState: mem.readState,
    persistState: mem.persistState,
    removeState: mem.removeState,
  });
  const resolve = async () => {
    const reports = await resolveAccountStates(resolveParams());
    const report = reports.find((r) => r.assetId === String(ctx.assetId));
    if (!report) throw new Error('no report for the asset');
    return report;
  };
  const stored = () => {
    const record = mem.store.get(String(ctx.assetId));
    if (!record) throw new Error('no stored state');
    return record;
  };
  const mint = (amount: bigint, submitTransaction: Submitter) =>
    mintConfidentialAsset({
      did: ctx.issuer.did,
      amount,
      record: stored(),
      polkadotApi: ctx.api,
      dart: createDirectDart(ctx.issuer.keys),
      submitTransaction,
      persistState: mem.persistState,
    });

  beforeAll(async () => {
    const api = await connectDevChain();
    ctx.api = api;
    // The issuer signs registration and mints: both need the account's own identity.
    const issuer = await setupTestIssuer(api, (await takeSlot()).issuer, {
      name: assetName,
    });
    ctx.issuer = issuer;
    ctx.pk = publicKeysOf(issuer.keys).accountPublicKey;
    ctx.assetId = issuer.assetId;
    await registerConfidentialAsset({
      assetId: issuer.assetId,
      did: issuer.did,
      polkadotApi: api,
      dart: createDirectDart(issuer.keys),
      submitTransaction: submitterFor(api, issuer.pair),
      persistState: mem.persistState,
      readState: mem.readState,
      removeState: mem.removeState,
    });
    await mint(100n, submitterFor(api, issuer.pair));
  }, 300_000);

  afterAll(async () => {
    ctx.issuer?.keys.clear();
    await ctx.api?.disconnect();
  });

  return {
    ctx,
    mem,
    resolveParams,
    resolve,
    stored,
    balanceOf: savedBalanceOf,
    mint,
  };
}
