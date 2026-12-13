import type { IndexedUpdate } from '@/services/indexer';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import { base64Decode, base64Encode } from '@polkadot/util-crypto';
import type { AccountAssetState } from '@polymesh/dart-wasm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HISTORY_BATCH } from '../accountHistory';
import type { ChainUpdateSource } from '../chainUpdateSource';
import { ChainSourceError } from '../chainUpdateSource';
import type { HistoryUpdateInput } from '../dartApi';
import type {
  LocalRelation,
  RecoverAccountStateParams,
  RecoveryFinding,
} from '../stateRecovery';
import {
  applyRecovery,
  classifyLocal,
  decideRecovery,
  listRecoverableAssets,
  recoverAccountState,
} from '../stateRecovery';
import type { UpdateSource } from '../updateSource';

// Recovery must run, and load, with no indexer code (the indexer source is injected here).
vi.mock('@/services/indexer/indexerClient', () => {
  throw new Error('the indexer must not be loaded by state recovery');
});

const F_HASH = '0x' + 'f0'.repeat(32);
const F_NUMBER = 1000;
const nullifier = (i: number) =>
  '0x' +
  ((i * 997 + 13) % 65536).toString(16).padStart(4, '0') +
  i.toString(16).padStart(60, '0');
const commitment = (i: number) => '0x' + i.toString(16).padStart(64, '0');
/** The leaf of the state after `i` updates: 999 is the registration. */
const leafOf = (i: number) => 999 + i;

/** What the fake chain holds at F, and what every read asked. */
const chain = {
  leaves: new Map<bigint, string>(),
  spent: new Set<string>(),
  leafReadsAt: [] as string[],
  leafIndicesRead: [] as bigint[],
  spentReadsAt: [] as string[],
  registrationAt: [] as (string | undefined)[],
  registration: 'found' as 'found' | 'not-registered' | 'mismatch' | 'too-far',
  order: [] as string[],
};

vi.mock('../chainRegistration', () => ({
  chainLeavesReader:
    (_api: unknown, at?: string) => async (indices: bigint[]) => {
      chain.leafReadsAt.push(at ?? 'latest');
      chain.leafIndicesRead.push(...indices);
      return indices.map((i) => chain.leaves.get(i) ?? null);
    },
  findChainRegistration: async ({
    finalized,
  }: {
    finalized?: { hash: string };
  }) => {
    chain.registrationAt.push(finalized?.hash);
    chain.order.push('registration');
    if (chain.registration === 'not-registered')
      return { kind: 'not-registered' };
    if (chain.registration === 'mismatch')
      return { kind: 'not-found', complete: true };
    if (chain.registration === 'too-far')
      return { kind: 'not-found', complete: false };
    return {
      kind: 'found',
      registration: {
        did: '0x' + '42'.repeat(32),
        counter: 0,
        commitment: commitment(0),
        leafIndex: String(leafOf(0)),
        block: null,
        atMs: null,
      },
    };
  },
}));
vi.mock('../nullifierSpent', () => ({
  queryNullifiersSpent: async ({
    nullifiers,
    at,
  }: {
    nullifiers: string[];
    at: string;
  }) => {
    chain.spentReadsAt.push(at);
    return new Map(nullifiers.map((n) => [n, chain.spent.has(n)]));
  },
}));
vi.mock('../finalizedBlock', () => ({
  readFinalizedBlock: async () => ({ hash: F_HASH, number: F_NUMBER, now: 0n }),
}));

interface FakeUpdate {
  kind?: string;
  amount?: string;
  block?: number;
}

/** `updates` on the chain: update `i` spends `nullifier(i)` and inserts `commitment(i + 1)`. */
function setChain(updates: FakeUpdate[]): IndexedUpdate[] {
  chain.leaves = new Map([[BigInt(leafOf(0)), commitment(0)]]);
  chain.spent = new Set();
  const rows = updates.map((u, i): IndexedUpdate => {
    const block = u.block ?? 100 + i;
    // Above F: not on chain at F, and its nullifier not spent there.
    if (block <= F_NUMBER) {
      chain.leaves.set(BigInt(leafOf(i + 1)), commitment(i + 1));
      chain.spent.add(nullifier(i));
    }
    return {
      id: String(leafOf(i + 1)).padStart(10, '0'),
      kind: u.kind ?? 'AssetMinting',
      nullifier: nullifier(i),
      amount: u.amount ?? '10',
      leafIndex: String(leafOf(i + 1)),
      commitment: commitment(i + 1),
      leg: null,
      block,
      atMs: null,
      extrinsicHash: null,
      call: null,
    };
  });
  return rows;
}

function fakeSource(
  name: 'indexer' | 'chain',
  rows: IndexedUpdate[],
  options: {
    withhold?: (u: IndexedUpdate) => boolean;
    rewrite?: (u: IndexedUpdate) => IndexedUpdate;
    fail?: Error;
  } = {},
) {
  const asked: bigint[] = [];
  const source: UpdateSource & { readsUsed: number } = {
    name,
    readsUsed: 0,
    lookup: async (nullifiers, { afterLeafIndex }) => {
      asked.push(afterLeafIndex);
      chain.order.push(`lookup:${name}`);
      if (options.fail) throw options.fail;
      const out = new Map<string, IndexedUpdate>();
      for (const r of rows) {
        if (!nullifiers.includes(r.nullifier)) continue;
        if (options.withhold?.(r)) continue;
        out.set(r.nullifier, options.rewrite ? options.rewrite(r) : r);
      }
      return out;
    },
  };
  return { source, asked };
}

/** A fake worker whose state bytes are `[position, balance]`. */
function fakeDart() {
  const state = (i: number, balance: number) => ({
    stateBytes: new Uint8Array([i, balance]),
    commitment: commitment(i),
    nullifiers: Array.from({ length: HISTORY_BATCH }, (_, k) =>
      nullifier(i + k),
    ),
  });
  let lockAfter: number | undefined;
  const dart = {
    historyStart: vi.fn(async () => state(0, 0)),
    historyApply: vi.fn(
      async ({
        stateBytes,
        updates,
      }: {
        stateBytes: Uint8Array;
        updates: HistoryUpdateInput[];
      }) => {
        if (lockAfter !== undefined && lockAfter-- <= 0) {
          throw Object.assign(new Error('locked'), { code: 'Locked' });
        }
        let i = stateBytes[0];
        let balance = stateBytes[1];
        const applied = [];
        let stoppedAt: { index: number; code: string } | undefined;
        for (const [index, u] of updates.entries()) {
          if (u.newCommitment !== commitment(i + 1)) {
            stoppedAt = { index, code: 'CommitmentMismatch' };
            break;
          }
          balance += Number(u.amount ?? 0n);
          i += 1;
          applied.push({
            amount: u.amount,
            balanceAfter: BigInt(balance),
            counterAfter: 0,
          });
        }
        return {
          ...state(i, balance),
          applied,
          ...(stoppedAt ? { stoppedAt } : {}),
          balance: BigInt(balance),
          counter: 0,
        };
      },
    ),
  };
  return {
    dart,
    lockAfter: (n: number) => {
      lockAfter = n;
    },
  };
}

/** A fake `AccountAssetState` from base64 bytes `[position, balance, pending?]`. */
function fakeRestore(stateBytes: string): AccountAssetState {
  const bytes = base64Decode(stateBytes);
  if (bytes.length < 2 || bytes[0] === 255) {
    throw Object.assign(new Error('bad'), { code: 'DecodeFailed' });
  }
  let i = bytes[0];
  const balance = bytes[1];
  let pending = bytes[2] === 1;
  let leafIndex: bigint | undefined =
    i === 0 && bytes[3] !== 1 ? undefined : BigInt(leafOf(i));
  const state = {
    hasPendingState: () => pending,
    discardPendingState: () => {
      pending = false;
    },
    leafIndex: () => leafIndex,
    setLeafIndex: (l: bigint) => {
      leafIndex = l;
    },
    toBytes: () => new Uint8Array([i, balance]),
    commitment: () => commitment(i),
    balance: () => BigInt(balance),
    counter: () => 0,
    upcomingNullifiers: (n: number) =>
      Array.from({ length: n }, (_, k) => nullifier(i + k)),
    nullifier: () => nullifier(i),
    pendingCommitment: () => (pending ? commitment(i + 1) : undefined),
    free: () => {
      i = -1;
    },
  };
  return state as unknown as AccountAssetState;
}

const ACCOUNT = '0x' + 'aa'.repeat(32);
const ASSET = '7';

function recordAt(
  position: number,
  extra: Partial<AccountAssetStateRecord> & { pending?: boolean } = {},
): AccountAssetStateRecord {
  const { pending, ...rest } = extra;
  return {
    version: 1,
    accountPublicKey: ACCOUNT,
    assetId: ASSET,
    stateBytes: base64Encode(
      new Uint8Array([position, 10 * position, pending ? 1 : 0, 1]),
    ),
    leafIndex: String(leafOf(position)),
    updatedAt: 1234,
    ...rest,
  };
}

function store(initial: AccountAssetStateRecord | null = null) {
  let record = initial;
  const persisted: AccountAssetStateRecord[] = [];
  return {
    readState: () => record,
    persistState: (r: AccountAssetStateRecord) => {
      persisted.push(r);
      record = r;
    },
    set: (r: AccountAssetStateRecord | null) => {
      record = r;
    },
    persisted,
  };
}

function params(
  extra: Partial<RecoverAccountStateParams> & {
    dart?: RecoverAccountStateParams['dart'];
  },
): RecoverAccountStateParams {
  return {
    polkadotApi: {} as ApiPromise,
    dart: extra.dart ?? fakeDart().dart,
    genesisHash: '0xgen',
    accountPublicKey: ACCOUNT,
    assetId: ASSET,
    mode: 'recover',
    indexer: null,
    readState: () => null,
    restoreState: fakeRestore,
    loadLeaf: () => null,
    saveLeaf: () => {},
    resolve: async () => {
      chain.order.push('resolve');
      return [];
    },
    ...extra,
  };
}

const asChain = (s: UpdateSource) => s as unknown as ChainUpdateSource;
const found = (f: RecoveryFinding) => {
  if (f.kind !== 'found')
    throw new Error(`expected found, got ${JSON.stringify(f)}`);
  return f;
};

beforeEach(() => {
  chain.leafReadsAt = [];
  chain.leafIndicesRead = [];
  chain.spentReadsAt = [];
  chain.registrationAt = [];
  chain.order = [];
  chain.registration = 'found';
});

describe('classifyLocal', () => {
  const path = [commitment(0), commitment(1), commitment(2)];
  const local = (i: number, hasPending = false, shelved = 0) => ({
    commitment: commitment(i),
    hasPending,
    shelved,
  });
  it('none', () => {
    expect(
      classifyLocal({
        local: 'none',
        recoveredCommitment: commitment(2),
        path,
      }),
    ).toBe('none');
  });
  it('unusable', () => {
    expect(
      classifyLocal({
        local: 'unusable',
        recoveredCommitment: commitment(2),
        path,
      }),
    ).toBe('unusable');
  });
  it('same', () => {
    expect(
      classifyLocal({
        local: local(2),
        recoveredCommitment: commitment(2),
        path,
      }),
    ).toBe('same');
  });
  it('same-with-pending', () => {
    expect(
      classifyLocal({
        local: local(2, true),
        recoveredCommitment: commitment(2),
        path,
      }),
    ).toBe('same-with-pending');
  });
  it('behind', () => {
    expect(
      classifyLocal({
        local: local(0),
        recoveredCommitment: commitment(2),
        path,
      }),
    ).toBe('behind');
  });
  it('behind-with-held', () => {
    expect(
      classifyLocal({
        local: local(1, false, 1),
        recoveredCommitment: commitment(2),
        path,
      }),
    ).toBe('behind-with-held');
    expect(
      classifyLocal({
        local: local(1, true),
        recoveredCommitment: commitment(2),
        path,
      }),
    ).toBe('behind-with-held');
  });
  it('ahead-or-foreign', () => {
    expect(
      classifyLocal({
        local: local(9),
        recoveredCommitment: commitment(2),
        path,
      }),
    ).toBe('ahead-or-foreign');
  });
});

describe('decideRecovery', () => {
  it.each<[LocalRelation, string, string]>([
    ['none', 'save', 'keep'],
    ['unusable', 'save', 'keep'],
    ['same', 'keep', 'keep'],
    ['same-with-pending', 'keep', 'keep'],
    ['behind', 'save', 'keep'],
    ['behind-with-held', 'confirm', 'keep'],
    ['ahead-or-foreign', 'confirm-danger', 'keep'],
  ])('%s: recover %s, verify %s', (relation, recover, verify) => {
    expect(decideRecovery(relation, 'recover')).toBe(recover);
    expect(decideRecovery(relation, 'verify')).toBe(verify);
  });

  it('never returns save for a record with a pending update or a shelf', () => {
    const path = [commitment(0), commitment(1), commitment(2), commitment(3)];
    for (let i = 0; i < 6; i++) {
      for (const [hasPending, shelved] of [
        [true, 0],
        [false, 1],
        [true, 3],
      ] as const) {
        for (let r = 0; r < 4; r++) {
          const relation = classifyLocal({
            local: { commitment: commitment(i), hasPending, shelved },
            recoveredCommitment: commitment(r),
            path: path.slice(0, r + 1),
          });
          expect(decideRecovery(relation, 'recover')).not.toBe('save');
        }
      }
    }
  });

  it('never returns save in verify mode', () => {
    for (const relation of [
      'none',
      'unusable',
      'same',
      'same-with-pending',
      'behind',
      'behind-with-held',
      'ahead-or-foreign',
    ] as LocalRelation[]) {
      expect(decideRecovery(relation, 'verify')).toBe('keep');
    }
  });
});

describe('recoverAccountState', () => {
  it('recovers from the registration and returns the state the walk ended at', async () => {
    const rows = setChain([{ amount: '100' }, { amount: '23' }, {}]);
    const indexer = fakeSource('indexer', rows);
    const chainSrc = fakeSource('chain', rows);
    const f = found(
      await recoverAccountState(
        params({
          indexerSource: indexer.source,
          chainSource: asChain(chainSrc.source),
        }),
      ),
    );
    expect(f.relation).toBe('none');
    expect(f.startedFrom).toBe('registration');
    expect(f.startLeafIndex).toBe('999');
    expect(f.sourcesUsed).toEqual(['indexer']);
    expect(f.replayed).toBe(3);
    expect(f.replayedFrom).toEqual({ indexer: 3, chain: 0 });
    expect(f.recovered).toMatchObject({
      commitment: commitment(3),
      nullifier: nullifier(3),
      leafIndex: String(leafOf(3)),
      balance: '133',
    });
    expect(chainSrc.asked).toEqual([]);
    expect(() =>
      JSON.stringify({ ...f, recovered: { ...f.recovered, stateBytes: [] } }),
    ).not.toThrow();
  });

  it('runs the resolver first', async () => {
    const rows = setChain([{}]);
    await recoverAccountState(
      params({ chainSource: asChain(fakeSource('chain', rows).source) }),
    );
    expect(chain.order[0]).toBe('resolve');
    expect(chain.order.indexOf('lookup:chain')).toBeGreaterThan(0);
  });

  it('reads everything at one finalized hash', async () => {
    const rows = setChain([{}, {}]);
    const f = found(
      await recoverAccountState(
        params({ chainSource: asChain(fakeSource('chain', rows).source) }),
      ),
    );
    expect(f.finalizedBlock).toBe(F_NUMBER);
    expect(new Set(chain.leafReadsAt)).toEqual(new Set([F_HASH]));
    expect(new Set(chain.spentReadsAt)).toEqual(new Set([F_HASH]));
    expect(chain.registrationAt).toEqual([F_HASH]);
  });

  it('starts from the local state when its leaf is on chain, and reads no leaf at or below it', async () => {
    const rows = setChain([{}, {}, {}, {}]);
    const chainSrc = fakeSource('chain', rows);
    const s = store(recordAt(2, { stale: true }));
    const { dart } = fakeDart();
    const f = found(
      await recoverAccountState(
        params({
          dart,
          readState: s.readState,
          chainSource: asChain(chainSrc.source),
        }),
      ),
    );
    expect(f.startedFrom).toBe('local');
    expect(f.startLeafIndex).toBe(String(leafOf(2)));
    expect(f.replayed).toBe(2);
    expect(f.relation).toBe('behind');
    expect(f.behindBy).toBe(2);
    expect(dart.historyStart).not.toHaveBeenCalled();
    expect(chain.registrationAt).toEqual([]);
    expect(chainSrc.asked.every((a) => a >= BigInt(leafOf(2)))).toBe(true);
    expect(chain.leafIndicesRead.every((i) => i >= BigInt(leafOf(2)))).toBe(
      true,
    );
    expect(f.recovered.commitment).toBe(commitment(4));
  });

  it("starts from the registration when the local leaf is not the chain's", async () => {
    const rows = setChain([{}, {}]);
    // Position 9: its leaf is not on this chain.
    const s = store(recordAt(9));
    const f = found(
      await recoverAccountState(
        params({
          readState: s.readState,
          chainSource: asChain(fakeSource('chain', rows).source),
        }),
      ),
    );
    expect(f.startedFrom).toBe('registration');
    expect(f.relation).toBe('ahead-or-foreign');
  });

  it('starts from the registration in verify mode', async () => {
    const rows = setChain([{}, {}]);
    const s = store(recordAt(2));
    const f = found(
      await recoverAccountState(
        params({
          mode: 'verify',
          readState: s.readState,
          chainSource: asChain(fakeSource('chain', rows).source),
        }),
      ),
    );
    expect(f.startedFrom).toBe('registration');
    expect(f.relation).toBe('same');
  });

  it("continues with the chain source from the indexer's last verified checkpoint when the indexer withholds the last update", async () => {
    const rows = setChain([{}, {}, {}]);
    const indexer = fakeSource('indexer', rows, {
      withhold: (u) => u.nullifier === nullifier(2),
    });
    const chainSrc = fakeSource('chain', rows);
    const f = found(
      await recoverAccountState(
        params({
          indexerSource: indexer.source,
          chainSource: asChain(chainSrc.source),
        }),
      ),
    );
    expect(chainSrc.asked[0]).toBe(BigInt(leafOf(2)));
    expect(f.sourcesUsed).toEqual(['indexer', 'chain']);
    expect(f.replayedFrom).toEqual({ indexer: 2, chain: 1 });
    expect(f.recovered.commitment).toBe(commitment(3));
  });

  it('continues with the chain source when an indexer row is refused', async () => {
    const rows = setChain([{}, {}, {}]);
    const indexer = fakeSource('indexer', rows, {
      rewrite: (u) =>
        u.nullifier === nullifier(1) ? { ...u, commitment: commitment(77) } : u,
    });
    const chainSrc = fakeSource('chain', rows);
    const f = found(
      await recoverAccountState(
        params({
          indexerSource: indexer.source,
          chainSource: asChain(chainSrc.source),
        }),
      ),
    );
    expect(chainSrc.asked[0]).toBe(BigInt(leafOf(1)));
    expect(f.sourcesUsed).toEqual(['indexer', 'chain']);
    expect(f.recovered.commitment).toBe(commitment(3));
  });

  it('continues with the chain source when the indexer fails', async () => {
    const rows = setChain([{}, {}]);
    const f = found(
      await recoverAccountState(
        params({
          indexerSource: fakeSource('indexer', rows, {
            fail: new Error('down'),
          }).source,
          chainSource: asChain(fakeSource('chain', rows).source),
        }),
      ),
    );
    expect(f.sourcesUsed).toEqual(['indexer', 'chain']);
    expect(f.replayedFrom).toEqual({ indexer: 0, chain: 2 });
  });

  it('is incomplete, and saves nothing, when the nullifier is still spent after every source', async () => {
    const rows = setChain([{}, {}, {}]);
    const withhold = (u: IndexedUpdate) => u.nullifier === nullifier(2);
    const s = store();
    const result = await recoverAccountState(
      params({
        readState: s.readState,
        indexerSource: fakeSource('indexer', rows, { withhold }).source,
        chainSource: asChain(fakeSource('chain', rows, { withhold }).source),
      }),
    );
    expect(result.kind).toBe('incomplete');
    if (result.kind !== 'incomplete') return;
    expect(result.reason).toBe('no-update-found');
    expect(result.progress.checkpoint.commitment).toBe(commitment(2));
    expect(s.persisted).toEqual([]);
  });

  it('reports a row the chain source refused', async () => {
    const rows = setChain([{}, {}]);
    const rewrite = (u: IndexedUpdate) =>
      u.nullifier === nullifier(1) ? { ...u, commitment: commitment(77) } : u;
    const result = await recoverAccountState(
      params({
        chainSource: asChain(fakeSource('chain', rows, { rewrite }).source),
      }),
    );
    expect(result).toMatchObject({
      kind: 'incomplete',
      reason: 'row-refused',
      detail: 'NotTheChainsCommitment',
    });
  });

  it("reports the chain source's failure, with the pruned history", async () => {
    const rows = setChain([{}]);
    const fail = new ChainSourceError({
      kind: 'history-pruned',
      oldestStateBlock: 700,
      missingLeaves: '3',
    });
    const result = await recoverAccountState(
      params({
        chainSource: asChain(fakeSource('chain', rows, { fail }).source),
      }),
    );
    expect(result).toMatchObject({
      kind: 'incomplete',
      reason: 'history-pruned',
      pruned: { oldestStateBlock: 700, missingLeaves: '3' },
    });
  });

  it('never uses a row above the finalized block', async () => {
    const rows = setChain([{}, {}, { block: F_NUMBER + 1 }]);
    const f = found(
      await recoverAccountState(
        params({
          indexerSource: fakeSource('indexer', rows).source,
          chainSource: asChain(fakeSource('chain', rows).source),
        }),
      ),
    );
    expect(f.recovered.commitment).toBe(commitment(2));
    expect(f.replayed).toBe(2);
  });

  it('leaves an indexer that dates a full batch above the finalized block, and finishes from the chain', async () => {
    const rows = setChain(
      Array.from({ length: HISTORY_BATCH + 1 }, () => ({ amount: '1' })),
    );
    // The commitments are the chain's leaves at F, but every block is a lie above F.
    const indexer = fakeSource('indexer', rows, {
      rewrite: (u) => ({ ...u, block: F_NUMBER + 5 }),
    });
    const chainSrc = fakeSource('chain', rows);
    const f = found(
      await recoverAccountState(
        params({
          indexerSource: indexer.source,
          chainSource: asChain(chainSrc.source),
        }),
      ),
    );
    expect(indexer.asked).toHaveLength(1);
    expect(f.sourcesUsed).toEqual(['indexer', 'chain']);
    expect(f.replayedFrom).toEqual({ indexer: 0, chain: HISTORY_BATCH + 1 });
    expect(f.recovered.commitment).toBe(commitment(HISTORY_BATCH + 1));
  });

  it('asks no source when the start state is already current', async () => {
    setChain([]);
    const indexer = fakeSource('indexer', []);
    const chainSrc = fakeSource('chain', []);
    const f = found(
      await recoverAccountState(
        params({
          indexerSource: indexer.source,
          chainSource: asChain(chainSrc.source),
        }),
      ),
    );
    expect(f.replayed).toBe(0);
    expect(f.sourcesUsed).toEqual([]);
    expect(indexer.asked).toEqual([]);
    expect(chainSrc.asked).toEqual([]);
  });

  it('reports locked when the worker locks, with its progress', async () => {
    const chainRows = setChain(
      Array.from({ length: HISTORY_BATCH + 3 }, () => ({ amount: '1' })),
    );
    const fake = fakeDart();
    fake.lockAfter(1);
    const chainSrc = asChain(fakeSource('chain', chainRows).source);
    const result = await recoverAccountState(
      params({ dart: fake.dart, chainSource: chainSrc }),
    );
    expect(result.kind).toBe('incomplete');
    if (result.kind !== 'incomplete') return;
    expect(result.reason).toBe('locked');
    expect(result.progress.replayed).toBe(HISTORY_BATCH);
    // Continue, unlocked: from the progress, not from the start.
    const { dart } = fakeDart();
    const f = found(
      await recoverAccountState(params({ dart, resume: result.progress })),
    );
    expect(dart.historyStart).not.toHaveBeenCalled();
    expect(f.replayed).toBe(HISTORY_BATCH + 3);
    expect(f.recovered.balance).toBe(String(HISTORY_BATCH + 3));
  });

  it.each([
    ['not-registered', 'not-registered'],
    ['mismatch', 'registration-mismatch'],
    ['too-far', 'registration-too-far'],
  ] as const)(
    'ends with %s from the registration lookup',
    async (lookup, kind) => {
      setChain([]);
      chain.registration = lookup;
      expect(
        await recoverAccountState(
          params({ chainSource: asChain(fakeSource('chain', []).source) }),
        ),
      ).toEqual({ kind });
    },
  );

  it("refuses a registration whose derived state is not the chain's leaf", async () => {
    setChain([]);
    chain.leaves.set(BigInt(leafOf(0)), commitment(55));
    expect(
      await recoverAccountState(
        params({ chainSource: asChain(fakeSource('chain', []).source) }),
      ),
    ).toEqual({ kind: 'registration-mismatch' });
  });
});

describe('applyRecovery', () => {
  const findingFor = async (
    s: ReturnType<typeof store>,
    updates = 2,
    mode: 'recover' | 'verify' = 'recover',
  ) => {
    const rows = setChain(Array.from({ length: updates }, () => ({})));
    return found(
      await recoverAccountState(
        params({
          mode,
          readState: s.readState,
          chainSource: asChain(fakeSource('chain', rows).source),
        }),
      ),
    );
  };
  const apply = (
    s: ReturnType<typeof store>,
    finding: Awaited<ReturnType<typeof findingFor>>,
    extra: Partial<Parameters<typeof applyRecovery>[0]> = {},
  ) =>
    applyRecovery({
      finding,
      accountPublicKey: ACCOUNT,
      assetId: ASSET,
      mode: 'recover',
      readState: s.readState,
      persistState: s.persistState,
      restoreState: fakeRestore,
      isLocked: () => false,
      ...extra,
    });

  it('saves an unflagged record for a missing state', async () => {
    const s = store();
    const result = apply(s, await findingFor(s));
    expect(result.kind).toBe('saved');
    expect(s.persisted).toHaveLength(1);
    const saved = s.persisted[0];
    expect(saved).toMatchObject({
      version: 1,
      accountPublicKey: ACCOUNT,
      assetId: ASSET,
      leafIndex: String(leafOf(2)),
    });
    for (const flag of [
      'stale',
      'pendingUnknown',
      'pendingTx',
      'shelved',
      'awaitingSignature',
    ]) {
      expect(saved).not.toHaveProperty(flag);
    }
  });

  it('sets the leaf index of a registration state with no update after it', async () => {
    const s = store();
    const result = apply(s, await findingFor(s, 0));
    expect(result.kind).toBe('saved');
    expect(s.persisted[0].leafIndex).toBe(String(leafOf(0)));
  });

  it('replaces unsupported bytes', async () => {
    const s = store({
      ...recordAt(0),
      stateBytes: base64Encode(new Uint8Array([255, 0])),
    });
    const finding = await findingFor(s);
    expect(finding.relation).toBe('unusable');
    expect(apply(s, finding).kind).toBe('saved');
  });

  it('writes nothing for same and same-with-pending', async () => {
    for (const pending of [false, true]) {
      const s = store(recordAt(2, { pending }));
      const finding = await findingFor(s, 2, 'verify');
      expect(finding.relation).toBe(pending ? 'same-with-pending' : 'same');
      expect(apply(s, finding).kind).toBe('kept');
      expect(apply(s, finding, { mode: 'recover' }).kind).toBe('kept');
      expect(s.persisted).toEqual([]);
    }
  });

  it('writes nothing in verify mode for a state behind', async () => {
    const s = store(recordAt(1));
    const finding = await findingFor(s, 3, 'verify');
    expect(finding.relation).toBe('behind');
    expect(apply(s, finding, { mode: 'verify' }).kind).toBe('kept');
    expect(s.persisted).toEqual([]);
  });

  it('asks before dropping a held update, and saves once confirmed', async () => {
    const s = store(
      recordAt(1, {
        stale: true,
        shelved: [
          {
            stateBytes: 'x',
            commitment: commitment(40),
            shelvedAt: 1,
          } as never,
        ],
      }),
    );
    const finding = await findingFor(s, 3);
    expect(finding.relation).toBe('behind-with-held');
    expect(apply(s, finding)).toEqual({
      kind: 'needs-confirmation',
      danger: false,
    });
    expect(s.persisted).toEqual([]);
    expect(apply(s, finding, { confirmed: true }).kind).toBe('saved');
    expect(s.persisted[0].shelved).toBeUndefined();
    expect(s.persisted[0].stale).toBeUndefined();
  });

  it('asks with danger for a local state off the path', async () => {
    const s = store(recordAt(9));
    const finding = await findingFor(s);
    expect(apply(s, finding)).toEqual({
      kind: 'needs-confirmation',
      danger: true,
    });
    expect(s.persisted).toEqual([]);
  });

  it('writes nothing when the record changed since the snapshot', async () => {
    const s = store();
    const finding = await findingFor(s);
    s.set(recordAt(1));
    expect(apply(s, finding).kind).toBe('changed-meanwhile');
    const t = store(recordAt(1));
    const other = await findingFor(t);
    t.set({ ...recordAt(1), updatedAt: 999 });
    expect(apply(t, other).kind).toBe('changed-meanwhile');
    expect([...s.persisted, ...t.persisted]).toEqual([]);
  });

  it('writes nothing while an action holds the state', async () => {
    const { withStateLock, isStateLocked } = await import('../stateLock');
    const s = store();
    const finding = await findingFor(s);
    let result: unknown;
    await withStateLock(ACCOUNT, ASSET, async () => {
      result = apply(s, finding, { isLocked: isStateLocked });
    });
    expect(result).toEqual({ kind: 'in-use' });
    expect(s.persisted).toEqual([]);
  });

  it('throws and writes nothing if the recovered bytes are not the recovered commitment', async () => {
    const s = store();
    const finding = await findingFor(s);
    const forged = {
      ...finding,
      recovered: { ...finding.recovered, commitment: commitment(66) },
    };
    expect(() => apply(s, forged)).toThrow(/does not match/);
    expect(s.persisted).toEqual([]);
  });
});

describe('listRecoverableAssets', () => {
  it('lists registered assets with no usable or current state', async () => {
    const records = new Map<string, AccountAssetStateRecord>([
      [
        '2',
        {
          ...recordAt(1),
          assetId: '2',
          stateBytes: base64Encode(new Uint8Array([255, 0])),
        },
      ],
      ['3', { ...recordAt(1), assetId: '3', stale: true }],
      ['4', { ...recordAt(1), assetId: '4' }],
    ]);
    const keys = ['4', '1', '3', '2'].map((id) => ({
      args: [{ toString: () => ACCOUNT }, { toString: () => id }],
    }));
    const api = {
      query: {
        confidentialAssets: {
          accountAssetRegistrations: { keys: vi.fn(async () => keys) },
        },
      },
    } as unknown as ApiPromise;
    const listed = await listRecoverableAssets({
      polkadotApi: api,
      accountPublicKey: ACCOUNT,
      readState: (_a, id) => records.get(id) ?? null,
      restoreState: fakeRestore,
    });
    // 1: no record; 2: unreadable; 3: stale. 4 is healthy.
    expect(listed).toEqual(['1', '2', '3']);
  });
});
