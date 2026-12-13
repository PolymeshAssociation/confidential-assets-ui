import {
  bindStateChain,
  getAccountAssetState,
  saveAccountAssetState,
} from '@/services/storage/assetStorage';
import {
  accountStateKey,
  legacyAccountStateKey,
} from '@/services/storage/keys';
import { stubLocalStorage } from '@/test/memoryStorage';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { AccountAssetState } from '@polymesh/dart-wasm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrateLegacyAccountStates } from '../stateChainMigration';

const G1 = '0x' + 'a1'.repeat(32);
const G2 = '0x' + 'a2'.repeat(32);
const A = '0x' + '11'.repeat(32);

/** The states the fake `restoreState` returns, by `stateBytes`. */
interface FakeState {
  commitment: string;
  leafIndex?: bigint;
  pending?: { commitment: string; leafIndex?: bigint };
}
const STATES: Record<string, FakeState> = {
  // Committed at leaf 3.
  QQ: { commitment: '0xC3', leafIndex: 3n },
  // Committed at leaf 5, with a pending update.
  Qg: {
    commitment: '0xc5',
    leafIndex: 5n,
    pending: { commitment: '0xd9', leafIndex: 9n },
  },
  // A registration not confirmed yet: no leaf index.
  Qw: { commitment: '0xc0' },
};

const freed = vi.fn();
function restoreState(stateBytes: string): AccountAssetState {
  const s = STATES[stateBytes];
  if (!s) throw new Error('UnsupportedStateVersion');
  let pending = s.pending;
  return {
    hasPendingState: () => pending !== undefined,
    discardPendingState: () => {
      pending = undefined;
    },
    commitment: () => pending?.commitment ?? s.commitment,
    leafIndex: () => pending?.leafIndex ?? s.leafIndex,
    free: freed,
  } as unknown as AccountAssetState;
}

function legacy(assetId: string, stateBytes: string): string {
  const r: AccountAssetStateRecord = {
    version: 1,
    accountPublicKey: A,
    assetId,
    stateBytes,
    leafIndex: STATES[stateBytes]?.leafIndex?.toString() ?? null,
    updatedAt: 1,
  };
  const raw = JSON.stringify(r);
  localStorage.setItem(legacyAccountStateKey(A, assetId), raw);
  return raw;
}

/** A chain holding `leaves` (index → commitment). */
function chain(leaves: Record<string, string>) {
  return vi.fn(async (indices: bigint[]) =>
    indices.map((i) => leaves[i.toString()] ?? null),
  );
}

beforeEach(() => {
  stubLocalStorage();
  freed.mockClear();
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  bindStateChain(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('migrateLegacyAccountStates', () => {
  it("moves a record whose commitment is the chain's leaf at its leaf index", async () => {
    const raw = legacy('7', 'QQ');
    const readLeaves = chain({ '3': '0xc3' });
    const summary = await migrateLegacyAccountStates({
      genesisHash: G1,
      readLeaves,
      restoreState,
    });
    expect(summary).toEqual({ adopted: 1, kept: 0 });
    expect(readLeaves).toHaveBeenCalledWith([3n]);
    expect(localStorage.getItem(accountStateKey(G1, A, '7'))).toBe(raw);
    expect(localStorage.getItem(legacyAccountStateKey(A, '7'))).toBeNull();
    expect(freed).toHaveBeenCalledTimes(1);
  });

  it('checks the committed state of a record with a pending update', async () => {
    legacy('7', 'Qg');
    const readLeaves = chain({ '5': '0xc5', '9': '0xd9' });
    const summary = await migrateLegacyAccountStates({
      genesisHash: G1,
      readLeaves,
      restoreState,
    });
    expect(readLeaves).toHaveBeenCalledWith([5n]);
    expect(summary).toEqual({ adopted: 1, kept: 0 });
  });

  it('keeps a record the chain does not hold, and reads every leaf in one call', async () => {
    const raw = legacy('7', 'QQ');
    legacy('8', 'Qg');
    const readLeaves = chain({ '3': '0xffff', '5': '0xc5' });
    const summary = await migrateLegacyAccountStates({
      genesisHash: G1,
      readLeaves,
      restoreState,
    });
    expect(summary).toEqual({ adopted: 1, kept: 1 });
    expect(readLeaves).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(legacyAccountStateKey(A, '7'))).toBe(raw);
    expect(localStorage.getItem(accountStateKey(G1, A, '7'))).toBeNull();
    expect(localStorage.getItem(accountStateKey(G1, A, '8'))).not.toBeNull();
  });

  it('keeps records it cannot check: no leaf index, or bytes it cannot decode', async () => {
    const noLeaf = legacy('7', 'Qw');
    const undecodable = legacy('8', 'RA');
    const readLeaves = chain({});
    const summary = await migrateLegacyAccountStates({
      genesisHash: G1,
      readLeaves,
      restoreState,
    });
    expect(summary).toEqual({ adopted: 0, kept: 2 });
    expect(readLeaves).not.toHaveBeenCalled();
    expect(localStorage.getItem(legacyAccountStateKey(A, '7'))).toBe(noLeaf);
    expect(localStorage.getItem(legacyAccountStateKey(A, '8'))).toBe(
      undecodable,
    );
  });

  it('keeps every record when the chain cannot be read', async () => {
    const raw = legacy('7', 'QQ');
    const summary = await migrateLegacyAccountStates({
      genesisHash: G1,
      readLeaves: () => Promise.reject(new Error('node down')),
      restoreState,
    });
    expect(summary).toEqual({ adopted: 0, kept: 1 });
    expect(localStorage.getItem(legacyAccountStateKey(A, '7'))).toBe(raw);
  });

  it('keeps every record when the chain read takes too long', async () => {
    vi.useFakeTimers();
    try {
      const raw = legacy('7', 'QQ');
      const done = migrateLegacyAccountStates({
        genesisHash: G1,
        readLeaves: () => new Promise(() => {}),
        restoreState,
        timeoutMs: 1000,
      });
      await vi.advanceTimersByTimeAsync(1000);
      expect(await done).toEqual({ adopted: 0, kept: 1 });
      expect(localStorage.getItem(legacyAccountStateKey(A, '7'))).toBe(raw);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never overwrites a record the network already holds', async () => {
    bindStateChain(G1);
    saveAccountAssetState({
      version: 1,
      accountPublicKey: A,
      assetId: '7',
      stateBytes: 'Qg',
      leafIndex: '5',
      updatedAt: 2,
    });
    const raw = legacy('7', 'QQ');
    const summary = await migrateLegacyAccountStates({
      genesisHash: G1,
      readLeaves: chain({ '3': '0xc3' }),
      restoreState,
    });
    expect(summary).toEqual({ adopted: 0, kept: 1 });
    expect(getAccountAssetState(A, '7')?.stateBytes).toBe('Qg');
    expect(localStorage.getItem(legacyAccountStateKey(A, '7'))).toBe(raw);
  });

  it('the first chain that verifies a record takes it', async () => {
    legacy('7', 'QQ');
    await migrateLegacyAccountStates({
      genesisHash: G1,
      readLeaves: chain({ '3': '0xc3' }),
      restoreState,
    });
    const second = chain({ '3': '0xc3' });
    const summary = await migrateLegacyAccountStates({
      genesisHash: G2,
      readLeaves: second,
      restoreState,
    });
    expect(summary).toEqual({ adopted: 0, kept: 0 });
    expect(second).not.toHaveBeenCalled();
    expect(localStorage.getItem(accountStateKey(G2, A, '7'))).toBeNull();
  });

  it('reads nothing from the chain when there is no legacy record', async () => {
    const readLeaves = chain({});
    expect(
      await migrateLegacyAccountStates({
        genesisHash: G1,
        readLeaves,
        restoreState,
      }),
    ).toEqual({ adopted: 0, kept: 0 });
    expect(readLeaves).not.toHaveBeenCalled();
  });
});
