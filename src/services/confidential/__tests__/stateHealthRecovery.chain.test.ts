// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// State health, continued from stateHealth.chain.test.ts (same setup, fixtures/stateHealth.ts):
// a spent state blocks proofs, a dropped update that lands after all is healed, an interrupted
// registration is rebuilt from the keys, a wallet signer's era end is recorded, and an update
// whose proof root is not finalized yet is kept. No indexer is involved.
import {
  TransactionError,
  TransactionOutcomeUnknownError,
} from '@/services/transaction/outcome';
import type { KeyringPair, TestIssuer } from '@/test/chain';
import {
  newDartKeys,
  registerDartAccount,
  sendAs,
  submitterFor,
  waitForFinalized,
  walletSubmitterFor,
} from '@/test/chain';
import { publicKeysOf } from '@/test/keys';
import type { ApiPromise } from '@polkadot/api';
import type { SubmittableExtrinsic } from '@polkadot/api/types';
import type { ISubmittableResult } from '@polkadot/types/types';
import type { AccountKeys } from '@polymesh/dart-wasm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createDirectDart } from '../dartDirect';
import { readFinalizedBlock } from '../finalizedBlock';
import { readStoredState, restoreAccountAssetState } from '../helpers';
import { mintConfidentialAsset } from '../mintAsset';
import {
  AlreadyRegisteredOnChainError,
  registerConfidentialAsset,
} from '../registerAsset';
import { StateStaleError } from '../stateErrors';
import { resolveAccountStates } from '../stateHealth';
import type { Submitter } from './fixtures/stateHealth';
import { memoryStore, stateHealthFixture } from './fixtures/stateHealth';

type Tx = SubmittableExtrinsic<'promise', ISubmittableResult>;

vi.mock('@/services/indexer/indexerClient', () => {
  throw new Error('the indexer must not be loaded by state health');
});

describe('state health recovery on the dev chain', () => {
  const h = stateHealthFixture('state recovery');
  const { mem, resolve, stored, balanceOf, mint } = h;
  let api: ApiPromise;
  let issuer: TestIssuer;
  let pair: KeyringPair;
  let keys: AccountKeys;
  let assetId: number;
  beforeAll(() => {
    ({ api, issuer, assetId } = h.ctx);
    ({ pair, keys } = issuer);
  });

  it('a spent nullifier blocks proofs', async () => {
    const backup = stored();
    await mint(1n, submitterFor(api, pair));
    const current = stored();
    // A restored backup: its nullifier was spent by the mint above.
    mem.store.set(backup.assetId, backup);

    const submitTransaction = vi.fn();
    await expect(
      mintConfidentialAsset({
        did: issuer.did,
        amount: 1n,
        record: backup,
        polkadotApi: api,
        dart: createDirectDart(keys),
        submitTransaction,
        persistState: mem.persistState,
      }),
    ).rejects.toBeInstanceOf(StateStaleError);
    expect(submitTransaction).not.toHaveBeenCalled();
    expect(stored().stale).toBe(true);
    expect(readStoredState(stored()).status).toBe('stale');

    const report = await resolve();
    expect(report.status).toBe('stale');
    expect(report.sight?.nullifierSpent).toBe(true);

    mem.store.set(current.assetId, current);
  }, 240_000);

  it('heals a dropped update that lands after all', async () => {
    const balanceBefore = balanceOf(stored());
    let kept: Tx | undefined;
    let deadline = 0;
    const keepAndLose: Submitter = async ({ tx, onSigned }) => {
      kept = tx;
      deadline = (await readFinalizedBlock(api)).number + 1;
      onSigned?.({ mortalUntilBlock: deadline });
      throw new TransactionError({ stage: 'lost', error: 'test' });
    };
    await expect(mint(4n, keepAndLose)).rejects.toBeInstanceOf(
      TransactionOutcomeUnknownError,
    );
    await waitForFinalized(api, deadline);
    const dropped = await resolve();
    expect(dropped.resolution).toBe('discarded');
    expect(stored().shelved).toHaveLength(1);
    expect(balanceOf(stored())).toBe(balanceBefore);

    // Someone sends the same proof after all (its real era is 64 blocks).
    await sendAs(api, pair, kept!);
    const healed = await resolve();
    expect(healed.resolution).toBe('restoredAndCommitted');
    expect(balanceOf(stored())).toBe(balanceBefore + 4n);
    expect(stored().shelved).toBeUndefined();
  }, 300_000);

  it('restores an interrupted registration from the keys', async () => {
    const otherKeys = newDartKeys();
    const other = memoryStore();
    try {
      await registerDartAccount(api, pair, issuer.did, otherKeys);
      const registration = otherKeys.accountAssetRegistration(
        assetId,
        issuer.did,
      );
      let proofHex: string;
      try {
        const proof = registration.batchedProof();
        try {
          proofHex = proof.toHex();
        } finally {
          proof.free();
        }
      } finally {
        registration.free();
      }
      // Registered on chain, with nothing stored on this device.
      await sendAs(
        api,
        pair,
        api.tx.confidentialAssets.registerAccountAssets(proofHex),
      );

      const submitTransaction = vi.fn();
      await expect(
        registerConfidentialAsset({
          assetId,
          did: issuer.did,
          polkadotApi: api,
          dart: createDirectDart(otherKeys),
          submitTransaction,
          persistState: other.persistState,
          readState: other.readState,
          removeState: other.removeState,
        }),
      ).rejects.toBeInstanceOf(AlreadyRegisteredOnChainError);
      expect(submitTransaction).not.toHaveBeenCalled();
      expect(other.store.get(String(assetId))?.pendingUnknown).toBe(true);

      const [report] = await resolveAccountStates({
        polkadotApi: api,
        accountPublicKey: publicKeysOf(otherKeys).accountPublicKey,
        listStates: other.listStates,
        readState: other.readState,
        persistState: other.persistState,
        removeState: other.removeState,
      });
      expect(report.resolution).toBe('leafIndexSet');
      const record = other.store.get(String(assetId))!;
      expect(record.leafIndex).toBe(report.leafIndex);
      const state = restoreAccountAssetState(record.stateBytes);
      try {
        const leaf = await api.query.confidentialAssets.accountLeaves(
          BigInt(record.leafIndex!),
        );
        expect(leaf.unwrap().toHex()).toBe(state.commitment());
      } finally {
        state.free();
      }
      expect(readStoredState(record).status).toBe('ok');
    } finally {
      otherKeys.clear();
    }
  }, 240_000);

  it('records the era end through a wallet signer', async () => {
    const start = (await readFinalizedBlock(api)).number;
    const firstSave = mem.history.length;
    await mint(1n, walletSubmitterFor(api, pair));
    const signed = mem.history[firstSave + 1];
    expect(signed.awaitingSignature).toBeUndefined();
    const end = signed.pendingTx?.mortalUntilBlock;
    expect(end).toBeGreaterThan(start);
    expect(end).toBeLessThanOrEqual(start + 80);
  }, 180_000);

  it('keeps an update whose proof root is not finalized yet', async (ctx) => {
    // A new account leaf, in a block that is not finalized yet: the next proof's root block
    // (read at the best head) is above the finalized head.
    const otherKeys = newDartKeys();
    try {
      await registerDartAccount(api, pair, issuer.did, otherKeys);
      const registration = otherKeys.accountAssetRegistration(
        assetId,
        issuer.did,
      );
      let proofHex: string;
      try {
        const proof = registration.batchedProof();
        try {
          proofHex = proof.toHex();
        } finally {
          proof.free();
        }
      } finally {
        registration.free();
      }
      await new Promise<void>((resolveInBlock, reject) => {
        let unsub: (() => void) | undefined;
        api.tx.confidentialAssets
          .registerAccountAssets(proofHex)
          .signAndSend(pair, (result) => {
            if (result.dispatchError) {
              unsub?.();
              reject(new Error(result.dispatchError.toString()));
            } else if (result.status.isInBlock || result.status.isFinalized) {
              unsub?.();
              resolveInBlock();
            }
          })
          .then((u) => {
            unsub = u;
          }, reject);
      });
    } finally {
      otherKeys.clear();
    }

    let eraEndHere = 0;
    const lostUnsent: Submitter = async ({ onSigned }) => {
      eraEndHere = (await readFinalizedBlock(api)).number + 4;
      onSigned?.({ mortalUntilBlock: eraEndHere });
      throw new TransactionError({ stage: 'lost', error: 'test' });
    };
    await expect(mint(3n, lostUnsent)).rejects.toBeInstanceOf(
      TransactionOutcomeUnknownError,
    );
    const rootBlock = stored().pendingTx!.rootBlock!;
    const report = await resolve();
    if (rootBlock <= report.sight!.checkedAtBlock) {
      // The root's block was finalized before the check: nothing to show here.
      ctx.skip();
      return;
    }
    expect(report).toMatchObject({
      status: 'pending',
      resolution: 'none',
      waitingFor: 'eraEnd',
    });
    expect(stored().pendingUnknown).toBe(true);

    // Once the era has ended (the root is finalized by then), it is dropped and shelved.
    await waitForFinalized(api, Math.max(eraEndHere, rootBlock));
    const later = await resolve();
    expect(later.resolution).toBe('discarded');
    expect(stored().shelved).toHaveLength(1);
  }, 240_000);
});
