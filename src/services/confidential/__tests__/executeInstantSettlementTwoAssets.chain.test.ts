// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// An instant settlement of two legs of two assets (fixtures/settlementScenario.ts): asset X is
// mediated by the receiver and a third party ("auditor"), asset Y by the receiver. The receiver
// is a party of both legs and a mediator of both: one unlock builds its two receiver proofs and
// its two acceptances.
import { readAssetState } from '@/dev/chain/assets';
import type { TransactionResult } from '@/services/transaction/types';
import { submitterFor } from '@/test/chain';
import { publicKeysOf } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDirectDart } from '../dartDirect';
import { restoreAccountAssetState } from '../helpers';
import type { InstantSettlementLeg, WithKeys } from '../settlement';
import { executeInstantSettlement } from '../settlement';
import type { Party } from './fixtures/settlementScenario';
import {
  MINT_X,
  MINT_Y,
  settlementScenarioFixture,
} from './fixtures/settlementScenario';

describe('an instant settlement of two assets on the dev chain', () => {
  const f = settlementScenarioFixture();
  const { sender, receiver, auditor, stored, stateOf } = f;
  let api: ApiPromise;
  beforeAll(() => {
    ({ api } = f.ctx);
  });

  const accountOf = (p: Party) => publicKeysOf(p.keys).accountPublicKey;
  const partyOf = (account: string) => {
    const found = [sender, receiver, auditor].find(
      (p) => accountOf(p) === account.toLowerCase(),
    );
    if (!found) throw new Error(`no party for ${account}`);
    return found;
  };

  /** Legs sender → receiver of X and of Y; `mediatorsOfX` defaults to both of X's mediators. */
  const instant = async (amounts: [bigint, bigint], mediatorsOfX?: Party[]) => {
    const owned: { free(): void }[] = [];
    const legs: InstantSettlementLeg[] = [];
    for (const [assetId, amount, mediators] of [
      [f.ctx.assetX, amounts[0], mediatorsOfX ?? [receiver, auditor]],
      [f.ctx.assetY, amounts[1], [receiver]],
    ] as const) {
      const { state: assetState } = await readAssetState(api, assetId);
      const leg: InstantSettlementLeg = {
        amount,
        senderPublicKeys: sender.keys.publicKeys(),
        receiverPublicKeys: receiver.keys.publicKeys(),
        assetState,
        mediatorAccountKeys: mediators.map(accountOf),
      };
      owned.push(assetState, leg.senderPublicKeys, leg.receiverPublicKeys);
      legs.push(leg);
    }
    const submit = submitterFor(api, sender.pair);
    const withKeysCalls: string[] = [];
    const withKeys: WithKeys = (account, op) => {
      withKeysCalls.push(account);
      return op(createDirectDart(partyOf(account).keys));
    };
    const params = {
      legs,
      submitter: sender.pair.address,
      polkadotApi: api,
      dart: createDirectDart(sender.keys),
      withKeys,
      withKeysCalls,
      submitTransaction: (args: Parameters<typeof submit>[0]) => {
        params.sent += 1;
        return submit(args);
      },
      readState: (account: string, asset: string) =>
        partyOf(account).store.get(asset) ?? null,
      persistState: (record: AccountAssetStateRecord) =>
        partyOf(record.accountPublicKey).store.set(record.assetId, record),
      sent: 0,
      free: () => {
        for (const o of owned) o.free();
      },
    };
    return params;
  };
  const run = async (params: Awaited<ReturnType<typeof instant>>) => {
    try {
      return await executeInstantSettlement(params);
    } finally {
      params.free();
    }
  };
  const updatesOf = (result: TransactionResult) =>
    result.events.filter(({ event }) =>
      api.events.confidentialAssets.AccountStateUpdated.is(event),
    ).length;

  it('two legs of two assets, with a party that also mediates', async () => {
    const { assetX, assetY } = f.ctx;
    expect(stateOf(sender, assetX).balance).toBe(MINT_X);
    expect(stateOf(sender, assetY).balance).toBe(MINT_Y);
    const params = await instant([30n, 20n]);
    const result = await run(params);
    expect(params.sent).toBe(1);
    // One unlock per key: the sender, the receiver (two proofs, two acceptances), the third.
    expect(params.withKeysCalls).toEqual(
      [sender, receiver, auditor].map(accountOf),
    );
    expect(updatesOf(result)).toBe(4);
    expect(
      result.parties.map((p) => [p.role, p.legId, p.assetId, p.status]),
    ).toEqual([
      ['sender', 0, String(assetX), 'committed'],
      ['sender', 1, String(assetY), 'committed'],
      ['receiver', 0, String(assetX), 'committed'],
      ['receiver', 1, String(assetY), 'committed'],
    ]);
    const leaves = result.parties.map((p) => p.leafIndex);
    expect(new Set(leaves).size).toBe(4);
    for (const party of result.parties) {
      const record = partyOf(party.accountPublicKey).store.get(party.assetId)!;
      expect(record.leafIndex).toBe(party.leafIndex);
      expect(record.pendingUnknown).toBeUndefined();
      const state = restoreAccountAssetState(record.stateBytes);
      try {
        expect(state.commitment()).toBe(party.commitment);
      } finally {
        state.free();
      }
    }
    expect(stateOf(sender, assetX).balance).toBe(MINT_X - 30n);
    expect(stateOf(sender, assetY).balance).toBe(MINT_Y - 20n);
    expect(stateOf(receiver, assetX).balance).toBe(30n);
    expect(stateOf(receiver, assetY).balance).toBe(20n);
  }, 400_000);

  it('a missing mediator acceptance is caught before anything is sent', async () => {
    const { assetX, assetY } = f.ctx;
    const before = [sender, receiver].flatMap((p) =>
      [assetX, assetY].map((a) => ({ ...stored(p, a) })),
    );
    // X's second mediator left out.
    const params = await instant([1n, 1n], [receiver]);
    const err = await run(params).catch((e: unknown) => e);
    console.log(
      '[instant settlement pin] a bundle without one of the mediators',
      (err as { name?: string })?.name,
      (err as { code?: string })?.code,
      (err as { dispatchError?: string })?.dispatchError,
      String((err as Error)?.message),
    );
    expect(err).toMatchObject({ name: 'DartWasmError', code: 'InvalidInput' });
    expect(params.sent).toBe(0);
    const after = [sender, receiver].flatMap((p) =>
      [assetX, assetY].map((a) => stored(p, a)),
    );
    expect(after).toEqual(before);
  }, 400_000);
});
