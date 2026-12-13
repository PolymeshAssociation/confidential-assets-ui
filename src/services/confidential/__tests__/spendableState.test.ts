import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import type { AccountAssetState } from '@polymesh/dart-wasm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DartApi } from '../dartApi';
import { persistAllOrPutBack } from '../helpers';
import {
  NO_LEAF_INDEX_MESSAGE,
  buildStateProof,
  flagStaleAfterRefusal,
  isNullifierUsedRefusal,
  openSpendableState,
  requireLeafIndex,
  resyncAfterNullifierUsed,
  withRestoredState,
} from '../spendableState';
import { StateNotSpendableError, StateStaleError } from '../stateErrors';

const afterFinalized = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../finalizedBlock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../finalizedBlock')>()),
  afterBestBlockFinalized: afterFinalized,
}));

/** A state double: `pending` says whether it holds a pending update. */
function fakeState(opts: { pending?: boolean; leafIndex?: bigint } = {}) {
  return {
    hasPendingState: () => opts.pending ?? false,
    leafIndex: () => opts.leafIndex,
    toBytes: () => new Uint8Array([7]),
    free: vi.fn(),
  };
}

const restored = vi.hoisted(() => ({
  state: null as unknown,
}));
vi.mock('../helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../helpers')>()),
  restoreAccountAssetState: vi.fn(() => restored.state),
}));
const calls = vi.hoisted(() => [] as string[]);
vi.mock('@/utils/curveTreeQueries', () => ({
  readAccountLeafPathInputs: vi.fn(
    async ({ currentLeafIndex }: { currentLeafIndex: bigint }) => {
      calls.push(`inputs ${currentLeafIndex}`);
      return { inputs: true };
    },
  ),
}));
const after = vi.hoisted(() => ({ fail: false }));
vi.mock('../stateAfterProof', () => ({
  stateAfterProof: (sent: { free(): void }, bytes: Uint8Array) => {
    if (after.fail) throw new Error('mismatch');
    sent.free();
    return { after: bytes };
  },
}));

const record = (
  flags: Partial<AccountAssetStateRecord> = {},
): AccountAssetStateRecord => ({
  version: 1,
  accountPublicKey: '0x01',
  assetId: '7',
  stateBytes: 'AA==',
  leafIndex: '4',
  updatedAt: 1,
  ...flags,
});

beforeEach(() => {
  calls.length = 0;
  after.fail = false;
});

describe('openSpendableState', () => {
  it('returns the restored state when it can be spent', () => {
    const state = fakeState();
    restored.state = state;
    expect(openSpendableState(record())).toBe(state);
    expect(state.free).not.toHaveBeenCalled();
  });

  it.each([
    ['stale', record({ stale: true }), fakeState(), StateStaleError],
    [
      'pendingUnknown',
      record({ pendingUnknown: true }),
      fakeState(),
      StateNotSpendableError,
    ],
    [
      'a pending update',
      record(),
      fakeState({ pending: true }),
      StateNotSpendableError,
    ],
  ])('refuses a %s state and frees it', (_, r, state, error) => {
    restored.state = state;
    expect(() => openSpendableState(r)).toThrow(error);
    expect(state.free).toHaveBeenCalledTimes(1);
  });
});

describe('requireLeafIndex', () => {
  it('returns the leaf index, or throws the one message without it', () => {
    expect(requireLeafIndex({ leafIndex: () => 0n })).toBe(0n);
    expect(() => requireLeafIndex({ leafIndex: () => undefined })).toThrow(
      NO_LEAF_INDEX_MESSAGE,
    );
  });
});

describe('buildStateProof', () => {
  const dart = {
    accountLeafPath: vi.fn(async () => {
      calls.push('path');
      return { pathBytes: new Uint8Array([2]) };
    }),
  } as unknown as Pick<DartApi, 'accountLeafPath'>;
  const polkadotApi = {} as ApiPromise;

  it('reads the path inputs, builds the path, then the proof, and checks the state', async () => {
    const state = fakeState({ leafIndex: 9n });
    const out = await buildStateProof({
      dart,
      polkadotApi,
      state: state as unknown as AccountAssetState,
      leafIndex: 9n,
      build: async (inputs) => {
        calls.push('build');
        expect(inputs).toEqual({
          stateBytes: new Uint8Array([7]),
          pathBytes: new Uint8Array([2]),
        });
        return { stateBytes: new Uint8Array([8]), proofHex: '0xab' };
      },
    });
    expect(calls).toEqual(['inputs 9', 'path', 'build']);
    expect(out.built.proofHex).toBe('0xab');
    expect(out.state).toEqual({ after: new Uint8Array([8]) });
    expect(state.free).toHaveBeenCalledTimes(1);
  });

  it('leaves the state to the caller when the build or the check fails', async () => {
    const state = fakeState({ leafIndex: 1n });
    const failure = new Error('ProofFailed');
    await expect(
      buildStateProof({
        dart,
        polkadotApi,
        state: state as unknown as AccountAssetState,
        leafIndex: 1n,
        build: async () => {
          throw failure;
        },
      }),
    ).rejects.toBe(failure);
    after.fail = true;
    await expect(
      buildStateProof({
        dart,
        polkadotApi,
        state: state as unknown as AccountAssetState,
        leafIndex: 1n,
        build: async () => ({ stateBytes: new Uint8Array([8]) }),
      }),
    ).rejects.toThrow('mismatch');
    expect(state.free).not.toHaveBeenCalled();
  });
});

describe('persistAllOrPutBack', () => {
  const a = record({ assetId: '1' });
  const b = record({ assetId: '2' });
  const next = (r: AccountAssetStateRecord) => ({
    ...r,
    pendingUnknown: true,
  });

  it('writes every record and returns a put-back of the originals', () => {
    const saved: AccountAssetStateRecord[] = [];
    const putBack = persistAllOrPutBack(
      [
        { next: next(a), original: a },
        { next: next(b), original: b },
      ],
      (r) => saved.push(r),
    );
    expect(saved).toEqual([next(a), next(b)]);
    putBack();
    expect(saved.slice(2)).toEqual([a, b]);
  });

  it('puts back what was written when a write throws, and throws it', () => {
    const saved: AccountAssetStateRecord[] = [];
    const full = new Error('full');
    expect(() =>
      persistAllOrPutBack(
        [
          { next: next(a), original: a },
          { next: next(b), original: b },
        ],
        (r) => {
          if (r.assetId === '2' && r.pendingUnknown) throw full;
          saved.push(r);
        },
      ),
    ).toThrow(full);
    expect(saved).toEqual([next(a), a]);
  });
});

describe('isNullifierUsedRefusal', () => {
  it("is the pallet's NullifierAlreadyUsed only", () => {
    expect(
      isNullifierUsedRefusal({
        section: 'confidentialAssets',
        name: 'NullifierAlreadyUsed',
      }),
    ).toBe(true);
    expect(
      isNullifierUsedRefusal({
        section: 'confidentialAssets',
        name: 'InvalidProof',
      }),
    ).toBe(false);
    expect(
      isNullifierUsedRefusal({
        section: 'other',
        name: 'NullifierAlreadyUsed',
      }),
    ).toBe(false);
  });
});

describe('flagStaleAfterRefusal', () => {
  const used = { section: 'confidentialAssets', name: 'NullifierAlreadyUsed' };

  it('saves the last record flagged stale after NullifierAlreadyUsed', () => {
    const persistState = vi.fn();
    expect(
      flagStaleAfterRefusal({ refusal: used, last: record(), persistState }),
    ).toBe(true);
    expect(persistState).toHaveBeenCalledWith({ ...record(), stale: true });
  });

  it('flags nothing after another refusal, without a record, or for a pendingUnknown one', () => {
    const persistState = vi.fn();
    const other = { section: 'confidentialAssets', name: 'InvalidProof' };
    expect(
      flagStaleAfterRefusal({ refusal: other, last: record(), persistState }),
    ).toBe(false);
    expect(
      flagStaleAfterRefusal({ refusal: used, last: undefined, persistState }),
    ).toBe(false);
    expect(
      flagStaleAfterRefusal({
        refusal: used,
        last: record({ pendingUnknown: true }),
        persistState,
      }),
    ).toBe(false);
    expect(persistState).not.toHaveBeenCalled();
  });
});

describe('withRestoredState', () => {
  it('returns what fn returns and frees the state, also when fn throws', () => {
    const state = fakeState({ leafIndex: 3n });
    const restore = vi.fn(() => state as unknown as AccountAssetState);
    expect(withRestoredState('AA==', (s) => s.leafIndex(), restore)).toBe(3n);
    expect(restore).toHaveBeenCalledWith('AA==');
    expect(state.free).toHaveBeenCalledTimes(1);
    expect(() =>
      withRestoredState(
        'AA==',
        () => {
          throw new Error('boom');
        },
        restore,
      ),
    ).toThrow('boom');
    expect(state.free).toHaveBeenCalledTimes(2);
  });
});

describe('resyncAfterNullifierUsed', () => {
  const api = {} as ApiPromise;

  beforeEach(() => afterFinalized.mockClear());

  it("starts the check after finality for the pallet's NullifierAlreadyUsed", () => {
    const check = vi.fn(async () => {});
    expect(
      resyncAfterNullifierUsed(
        api,
        { section: 'confidentialAssets', name: 'NullifierAlreadyUsed' },
        check,
      ),
    ).toBe(true);
    expect(afterFinalized).toHaveBeenCalledWith(api, check);
  });

  it('starts nothing for another refusal, another pallet, or none', () => {
    const check = vi.fn(async () => {});
    for (const refusal of [
      { section: 'confidentialAssets', name: 'InvalidProof' },
      { section: 'otherPallet', name: 'NullifierAlreadyUsed' },
      undefined,
    ]) {
      expect(resyncAfterNullifierUsed(api, refusal, check)).toBe(false);
    }
    expect(afterFinalized).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
  });
});
