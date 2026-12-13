/**
 * Fake transaction results and account states with a pending update, for unit tests of the
 * submit-and-commit paths.
 */

import type { TransactionResult } from '@/services/transaction/types';
import type { EventRecord } from '@polkadot/types/interfaces';
import type { AccountAssetState } from '@polymesh/dart-wasm';
import { vi } from 'vitest';

/** A finalized transaction's result carrying `events` (and `signer`, when given). */
export const txResult = (
  events: EventRecord[],
  signer?: string,
): TransactionResult => ({
  txHash: '0xaa',
  blockHash: '0xbb',
  blockNumber: 10,
  txIndex: 1,
  events,
  ...(signer === undefined ? {} : { signer }),
});

/** The pending commitment of `fakePendingState`'s update. */
export const C_PENDING = '0x' + 'cd'.repeat(32);
/** `fakePendingState`'s bytes while the update is pending. */
export const WITH_PENDING = new Uint8Array([1, 2]);
/** `fakePendingState`'s bytes after the update is committed. */
export const COMMITTED = new Uint8Array([3]);
/** `fakePendingState`'s bytes after the update is discarded. */
export const CURRENT = new Uint8Array([4]);

/**
 * A state with a pending update: its bytes say which phase it is in (`WITH_PENDING`,
 * `COMMITTED`, `CURRENT`). Committing checks the commitment against `C_PENDING`. The commit
 * and discard methods are `vi.fn` spies.
 */
export function fakePendingState() {
  let bytes = WITH_PENDING;
  let leafIndex: bigint | undefined = 4n;
  const state = {
    toBytes: () => bytes,
    leafIndex: () => leafIndex,
    balance: () => 0n,
    hasPendingState: () => bytes === WITH_PENDING,
    commitPendingState: vi.fn((index: bigint, commitment: string) => {
      if (commitment !== C_PENDING) throw new Error('CommitmentMismatch');
      bytes = COMMITTED;
      leafIndex = index;
    }),
    discardPendingState: vi.fn(() => {
      bytes = CURRENT;
      return true;
    }),
    free: () => {},
  };
  return state as typeof state & AccountAssetState;
}

/** The pending commitment of `fakeIndexedPendingState(n)`. */
export const pendingCommitmentOf = (n: number) =>
  '0x' + n.toString(16).padStart(2, '0').repeat(32);

/**
 * Party `n`'s state with a pending update, for tests with several parties: its bytes are
 * `[n, phase]` (2 pending, 3 committed, 1 discarded), its pending commitment
 * `pendingCommitmentOf(n)`, its balance `100n + n` once committed.
 */
export function fakeIndexedPendingState(n: number) {
  let phase: 'pending' | 'committed' | 'current' = 'pending';
  let leafIndex: bigint | undefined = 4n;
  const state = {
    toBytes: () =>
      new Uint8Array([
        n,
        phase === 'pending' ? 2 : phase === 'current' ? 1 : 3,
      ]),
    leafIndex: () => leafIndex,
    balance: () => (phase === 'committed' ? 100n + BigInt(n) : 0n),
    hasPendingState: () => phase === 'pending',
    pendingCommitment: () =>
      phase === 'pending' ? pendingCommitmentOf(n) : undefined,
    commitPendingState: (index: bigint, commitment: string) => {
      if (commitment !== pendingCommitmentOf(n))
        throw new Error('CommitmentMismatch');
      phase = 'committed';
      leafIndex = index;
    },
    discardPendingState: () => {
      phase = 'current';
      return true;
    },
    free: () => {},
  };
  return state as unknown as AccountAssetState;
}
