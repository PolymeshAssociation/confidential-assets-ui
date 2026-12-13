// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// State health (fixtures/stateHealth.ts): the bucketed nullifier check agrees with the exact
// storage lookup, an unknown outcome that landed is committed at the chain's leaf, one that can
// no longer land is dropped and shelved, and a never-signed update is dropped at once. No
// indexer is involved. More cases are in stateHealthRecovery.chain.test.ts.
import { findAccountStateUpdated } from '@/services/transaction/events';
import {
  TransactionError,
  TransactionOutcomeUnknownError,
} from '@/services/transaction/outcome';
import type { TransactionResult } from '@/services/transaction/types';
import type { KeyringPair, TestIssuer } from '@/test/chain';
import { sendAs, submitterFor, waitForFinalized } from '@/test/chain';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readFinalizedBlock } from '../finalizedBlock';
import { readStoredState, restoreAccountAssetState } from '../helpers';
import { queryNullifiersSpent } from '../nullifierSpent';
import type { Submitter } from './fixtures/stateHealth';
import { stateHealthFixture } from './fixtures/stateHealth';

vi.mock('@/services/indexer/indexerClient', () => {
  throw new Error('the indexer must not be loaded by state health');
});

describe('state health on the dev chain', () => {
  const h = stateHealthFixture('state health');
  const { mem, resolveParams, resolve, stored, balanceOf, mint } = h;
  let api: ApiPromise;
  let issuer: TestIssuer;
  let pair: KeyringPair;
  beforeAll(() => {
    ({ api, issuer } = h.ctx);
    ({ pair } = issuer);
  });

  it('reports a committed state as current', async () => {
    const report = await resolve();
    const finalized = await readFinalizedBlock(api);
    expect(report.status).toBe('current');
    expect(report.resolution).toBe('none');
    expect(report.sight?.nullifierSpent).toBe(false);
    expect(report.sight!.checkedAtBlock).toBeLessThanOrEqual(finalized.number);
  }, 60_000);

  it('agrees with the exact storage lookup', async () => {
    const nullifierOf = (record: AccountAssetStateRecord) => {
      const state = restoreAccountAssetState(record.stateBytes);
      try {
        return state.nullifier();
      } finally {
        state.free();
      }
    };
    const before = nullifierOf(stored());
    await mint(1n, submitterFor(api, pair));
    const after = nullifierOf(stored());

    const finalized = await readFinalizedBlock(api);
    const spent = await queryNullifiersSpent({
      polkadotApi: api,
      nullifiers: [before, after],
      at: finalized.hash,
    });
    expect(spent.get(before)).toBe(true);
    expect(spent.get(after)).toBe(false);
    // The exact lookup is fine in a test on a dev chain; the app never makes it.
    expect(
      (
        await api.query.confidentialAssets.accountStateCommitmentNullifiers(
          before,
        )
      ).isSome,
    ).toBe(true);
    expect(
      (
        await api.query.confidentialAssets.accountStateCommitmentNullifiers(
          after,
        )
      ).isSome,
    ).toBe(false);
  }, 180_000);

  it('a landed unknown outcome resolves to the committed state', async () => {
    const balanceBefore = balanceOf(stored());
    let landed: TransactionResult | undefined;
    const lostAfterLanding: Submitter = async ({ tx, onSigned }) => {
      landed = await sendAs(api, pair, tx, onSigned);
      throw new TransactionError({ stage: 'lost', error: 'test' });
    };
    await expect(mint(10n, lostAfterLanding)).rejects.toBeInstanceOf(
      TransactionOutcomeUnknownError,
    );
    const flagged = stored();
    expect(flagged.pendingUnknown).toBe(true);
    expect(flagged.pendingTx?.kind).toBe('AssetMinting');
    expect(typeof flagged.pendingTx?.rootBlock).toBe('number');

    const report = await resolve();
    expect(report.resolution).toBe('committed');
    expect(report.status).toBe('current');
    const event = findAccountStateUpdated(landed!.events, api);
    const record = stored();
    expect(record.pendingUnknown).toBeUndefined();
    expect(record.pendingTx).toBeUndefined();
    expect(record.leafIndex).toBe(event.leafIndex.toString());
    expect(report.leafIndex).toBe(event.leafIndex.toString());
    const state = restoreAccountAssetState(record.stateBytes);
    try {
      expect(state.balance()).toBe(balanceBefore + 10n);
      expect(state.hasPendingState()).toBe(false);
      expect(state.commitment()).toBe(event.commitment);
    } finally {
      state.free();
    }

    // The leaf index is right: a plain mint from the record succeeds.
    const next = await mint(1n, submitterFor(api, pair));
    expect(next.balance).toBe(balanceBefore + 11n);
  }, 240_000);

  let eraEnd = 0;
  let balanceBeforeDrop = 0n;

  it('keeps a sent transaction while it can still land', async () => {
    balanceBeforeDrop = balanceOf(stored());
    const lostUnsent: Submitter = async ({ onSigned }) => {
      eraEnd = (await readFinalizedBlock(api)).number + 4;
      onSigned?.({ mortalUntilBlock: eraEnd });
      throw new TransactionError({ stage: 'lost', error: 'test' });
    };
    await expect(mint(5n, lostUnsent)).rejects.toBeInstanceOf(
      TransactionOutcomeUnknownError,
    );
    const flagged = stored();
    expect(flagged.pendingTx?.mortalUntilBlock).toBe(eraEnd);

    const report = await resolve();
    expect(report).toMatchObject({
      status: 'pending',
      waitingFor: 'eraEnd',
      discardAtBlock: eraEnd,
      resolution: 'none',
    });
    expect(stored().stateBytes).toBe(flagged.stateBytes);
  }, 180_000);

  it('drops it once its era has ended, and shelves it', async () => {
    await waitForFinalized(api, eraEnd);
    const report = await resolve();
    expect(report.resolution).toBe('discarded');
    const record = stored();
    expect(record.pendingUnknown).toBeUndefined();
    expect(record.pendingTx).toBeUndefined();
    expect(record.shelved).toHaveLength(1);
    expect(balanceOf(record)).toBe(balanceBeforeDrop);

    await mint(2n, submitterFor(api, pair));
    expect(stored().shelved).toBeUndefined();
    expect(balanceOf(stored())).toBe(balanceBeforeDrop + 2n);
  }, 240_000);

  it('drops at once an update that was never signed', async () => {
    const firstSave = mem.history.length;
    const neverSigned: Submitter = async () => {
      throw new TransactionError({ stage: 'notSent', error: 'test' });
    };
    await expect(mint(3n, neverSigned)).rejects.toThrow();
    const unsent = mem.history[firstSave];
    expect(unsent.awaitingSignature).toBe(true);
    // As if the tab had closed while the wallet prompt was open.
    mem.store.set(unsent.assetId, unsent);

    const report = await resolve();
    expect(report.resolution).toBe('discarded');
    expect(report.waitingFor).toBeUndefined();
    const record = stored();
    expect(record.shelved).toBeUndefined();
    expect(record.pendingUnknown).toBeUndefined();
    expect(readStoredState(record).status).toBe('ok');
  }, 180_000);

  it('runs with no indexer', () => {
    // The indexer mock above throws if anything loads the indexer client, and the resolver
    // takes no client but the node's.
    expect(Object.keys(resolveParams()).sort()).toEqual([
      'accountPublicKey',
      'listStates',
      'persistState',
      'polkadotApi',
      'readState',
      'removeState',
    ]);
  });
});
