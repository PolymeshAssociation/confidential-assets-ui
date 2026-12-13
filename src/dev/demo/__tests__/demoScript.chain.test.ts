// Integration test against the local dev chain (CHAIN_TEST_NODE_URL). Run with
// `pnpm test:chain`; excluded from `pnpm test`.
//
// The guided demo's setup, run with this worker's pool slot as its actors and new random keys:
// never Alice, never the demo's own phrases or signing accounts.
import { createDirectDart } from '@/services/confidential/dartDirect';
import type { Slot } from '@/test/chain';
import { connectDevChain, submitterFor, takeSlot } from '@/test/chain';
import { keysFromMnemonic, newMnemonic, publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import type { AccountKeys } from '@polymesh/dart-wasm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DemoRole } from '../../devSigner';
import { DEMO_ROLES } from '../../devSigner';
import type { DemoRecord } from '../demoRecord';
import { usesAlice } from '../plan';
import type { DemoEnv } from '../runner';
import { previewSetup, runSetup, savedBalance } from '../runner';
import { runWalkStep, walkFacts } from '../walk';

/** The pool member each actor signs as. */
const MEMBER_OF: Record<DemoRole, keyof Slot> = {
  issuer: 'issuer',
  auditor: 'auditor',
  mediator: 'mediator',
  investorA: 'receiver',
  investorB: 'fee',
};

describe('the guided demo setup on the dev chain', () => {
  let api: ApiPromise;
  let slot: Slot;
  const keys = {} as Record<DemoRole, AccountKeys>;
  const stored = new Set<DemoRole>();
  const states = new Map<string, AccountAssetStateRecord>();
  let record: DemoRecord | null = null;
  /** `section.method` of every transaction sent. */
  const sent: string[] = [];
  /** Who signed each transaction. */
  const signers: { role: DemoRole; call: string }[] = [];
  let env: DemoEnv;

  beforeAll(async () => {
    api = await connectDevChain();
    slot = await takeSlot();
    for (const role of DEMO_ROLES) keys[role] = keysFromMnemonic(newMnemonic());
    const pairOf = (role: DemoRole) => slot[MEMBER_OF[role]].pair;
    const publicKeys = Object.fromEntries(
      DEMO_ROLES.map((r) => [r, publicKeysOf(keys[r])]),
    ) as Record<DemoRole, ReturnType<typeof publicKeysOf>>;
    env = {
      api,
      address: (role) => pairOf(role).address,
      submitter: (role) => {
        const submit = submitterFor(api, pairOf(role));
        return (args) => {
          const call = `${args.tx.method.section}.${args.tx.method.method}`;
          sent.push(call);
          signers.push({ role, call });
          return submit(args);
        };
      },
      alice: null,
      keys: {
        publicKeys: (role) => publicKeys[role],
        isStored: (role) => stored.has(role),
        add: async (role) => {
          stored.add(role);
        },
        withKeys: (role, operation) => operation(createDirectDart(keys[role])),
        keyless: () => createDirectDart(keys.issuer),
      },
      states: {
        read: (account, asset) =>
          states.get(`${account.toLowerCase()}:${asset}`) ?? null,
        persist: (r) => {
          states.set(`${r.accountPublicKey.toLowerCase()}:${r.assetId}`, r);
        },
      },
      loadRecord: () => record,
      saveRecord: (r) => {
        record = structuredClone(r);
      },
      onEvent: (event) => {
        if (event.kind === 'done')
          console.log(`[demo] ${event.action.step} done`);
      },
      resetLocal: () => {
        states.clear();
        record = null;
      },
    };
  });

  afterAll(async () => {
    for (const role of DEMO_ROLES) keys[role]?.clear();
    await api?.disconnect();
  });

  it('plans no Alice action for pool members', async () => {
    const plan = await previewSetup(env);
    expect(plan.length).toBeGreaterThan(0);
    expect(plan.some((a) => a.kind === 'stop')).toBe(false);
    expect(usesAlice(plan)).toBe(false);
  });

  it('sets up, and a second run sends nothing', async () => {
    await runSetup(env);
    const assetId = record!.assetId!;
    expect(savedBalance(env, 'issuer', assetId)).toBe(1_000_000n - 50_000n);
    expect(savedBalance(env, 'investorA', assetId)).toBe(50_000n);
    expect(savedBalance(env, 'investorB', assetId)).toBe(0n);
    expect(
      sent.filter((s) => s === 'confidentialAssets.registerAccounts'),
    ).toHaveLength(DEMO_ROLES.length);

    const before = sent.length;
    expect(await previewSetup(env)).toEqual([]);
    await runSetup(env);
    expect(sent.length).toBe(before);
  }, 900_000);

  it('walks one transfer to the end, created by the issuer, no party to it', async () => {
    const assetId = record!.assetId!;
    const before = signers.length;
    for (const step of ['W1', 'W4', 'W5', 'W6', 'W7'] as const) {
      expect(await runWalkStep(env, step)).toBeGreaterThan(0);
    }
    const settlementId = record!.settlementId!;
    expect(signers.slice(before)).toEqual([
      { role: 'issuer', call: 'confidentialAssets.createSettlement' },
      { role: 'investorA', call: 'confidentialAssets.senderAffirmation' },
      { role: 'investorB', call: 'confidentialAssets.receiverAffirmation' },
      { role: 'mediator', call: 'confidentialAssets.mediatorAffirmation' },
      { role: 'investorB', call: 'confidentialAssets.receiverClaim' },
      { role: 'investorA', call: 'confidentialAssets.senderUpdateCounter' },
    ]);
    expect((await walkFacts(api, settlementId)).settlement).toBe('Finalized');
    // 500.00 issued, 125.00 sent.
    expect(savedBalance(env, 'investorA', assetId)).toBe(37_500n);
    expect(savedBalance(env, 'investorB', assetId)).toBe(12_500n);

    // Repeated, every step finds itself done and sends nothing.
    const sentBefore = sent.length;
    for (const step of ['W1', 'W4', 'W5', 'W6', 'W7'] as const) {
      expect(await runWalkStep(env, step)).toBe(0);
    }
    expect(sent.length).toBe(sentBefore);
  }, 900_000);

  it('with the record dropped, registers no account again and creates a new asset', async () => {
    const oldAsset = record!.assetId!;
    record = null;
    const before = sent.length;
    await runSetup(env);
    const since = sent.slice(before);
    expect(since).not.toContain('confidentialAssets.registerAccounts');
    expect(
      since.filter((s) => s === 'confidentialAssets.createAsset'),
    ).toHaveLength(1);
    expect(record!.assetId).not.toBe(oldAsset);
    expect(savedBalance(env, 'investorA', record!.assetId!)).toBe(50_000n);
  }, 600_000);
});
