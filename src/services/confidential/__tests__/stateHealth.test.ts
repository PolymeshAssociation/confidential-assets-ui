import { hex32 } from '@/test/hex';
import { keysFromMnemonic, newMnemonic } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import { base64Decode, base64Encode } from '@polkadot/util-crypto';
import type { AccountAssetState, AccountKeys } from '@polymesh/dart-wasm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { findAccountLeaves } from '../accountLeafLookup';
import { readStoredState, settleRecord, stateRecord } from '../helpers';
import { queryNullifiersSpent } from '../nullifierSpent';
import { StateStaleError } from '../stateErrors';
import type { HealthFacts } from '../stateHealth';
import {
  assertStateCurrent,
  decideHealth,
  resolveAccountStates,
} from '../stateHealth';
import { withStateLock } from '../stateLock';

vi.mock('@/services/indexer/indexerClient', () => {
  throw new Error('the indexer must not be loaded by state health');
});
vi.mock('../nullifierSpent', () => ({ queryNullifiersSpent: vi.fn() }));
vi.mock('../accountLeafLookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../accountLeafLookup')>()),
  findAccountLeaves: vi.fn(),
}));

const querySpent = vi.mocked(queryNullifiersSpent);
const findLeaves = vi.mocked(findAccountLeaves);

// ============================================================================
// decideHealth
// ============================================================================

const registeredFacts = (over: Partial<HealthFacts> = {}): HealthFacts => ({
  hasPending: true,
  leafIndexSet: true,
  awaitingSignature: false,
  nullifierSpent: false,
  scanComplete: true,
  finalizedBlock: 100,
  proofExpired: false,
  ...over,
});

const registrationFacts = (over: Partial<HealthFacts> = {}): HealthFacts => ({
  hasPending: false,
  leafIndexSet: false,
  awaitingSignature: false,
  nullifierSpent: false,
  registered: false,
  scanComplete: true,
  finalizedBlock: 100,
  proofExpired: false,
  ...over,
});

describe('decideHealth', () => {
  it('A1 commits a landed pending update at its leaf', () => {
    expect(
      decideHealth(
        registeredFacts({ nullifierSpent: true, pendingLeafIndex: 9n }),
      ),
    ).toEqual({ do: 'commit', leafIndex: 9n });
  });

  it('A2 restores a shelved update whose commitment is a leaf', () => {
    expect(
      decideHealth(
        registeredFacts({
          nullifierSpent: true,
          hasPending: false,
          shelvedLeaf: { entry: 1, leafIndex: 7n },
        }),
      ),
    ).toEqual({ do: 'restoreShelved', entry: 1, leafIndex: 7n });
  });

  it('A3 waits for a spent state whose leaf scan is incomplete', () => {
    expect(
      decideHealth(
        registeredFacts({ nullifierSpent: true, scanComplete: false }),
      ),
    ).toEqual({ do: 'wait', waitingFor: 'scan' });
  });

  it('A4 marks a spent state without a matching leaf stale', () => {
    expect(decideHealth(registeredFacts({ nullifierSpent: true }))).toEqual({
      do: 'markStale',
    });
  });

  it('A5 does nothing for an unspent state without a pending update', () => {
    expect(decideHealth(registeredFacts({ hasPending: false }))).toEqual({
      do: 'nothing',
    });
  });

  it('A6 discards, without shelving, an update that was never signed', () => {
    expect(decideHealth(registeredFacts({ awaitingSignature: true }))).toEqual({
      do: 'discard',
      shelve: false,
    });
  });

  it('A7 discards, without shelving, an update whose proof expired', () => {
    expect(
      decideHealth(
        registeredFacts({ proofExpired: true, mortalUntilBlock: 50 }),
      ),
    ).toEqual({ do: 'discard', shelve: false });
  });

  it('A8 discards and shelves once the era has ended and the nullifier is unspent', () => {
    expect(decideHealth(registeredFacts({ mortalUntilBlock: 100 }))).toEqual({
      do: 'discard',
      shelve: true,
    });
  });

  it('A9 waits while the extrinsic can still be included', () => {
    expect(decideHealth(registeredFacts({ mortalUntilBlock: 101 }))).toEqual({
      do: 'wait',
      waitingFor: 'eraEnd',
      discardAtBlock: 101,
    });
  });

  it('A10 waits for the proof to expire when the era end is unknown', () => {
    expect(decideHealth(registeredFacts())).toEqual({
      do: 'wait',
      waitingFor: 'proofExpiry',
    });
  });

  it('B1 marks a spent registration state stale', () => {
    expect(
      decideHealth(
        registrationFacts({ nullifierSpent: true, registered: true }),
      ),
    ).toEqual({ do: 'markStale' });
  });

  it('B2 sets the leaf index of a registration found on chain', () => {
    expect(
      decideHealth(
        registrationFacts({ registered: true, registrationLeafIndex: 4n }),
      ),
    ).toEqual({ do: 'setLeafIndex', leafIndex: 4n });
  });

  it('B3 waits for a registration whose leaf scan is incomplete', () => {
    expect(
      decideHealth(
        registrationFacts({ registered: true, scanComplete: false }),
      ),
    ).toEqual({ do: 'wait', waitingFor: 'scan' });
  });

  it('B4 marks a registration on chain without its leaf stale', () => {
    expect(decideHealth(registrationFacts({ registered: true }))).toEqual({
      do: 'markStale',
    });
  });

  it('B5 removes a registration that was never signed', () => {
    expect(
      decideHealth(registrationFacts({ awaitingSignature: true })),
    ).toEqual({ do: 'remove' });
  });

  it('B6 removes a registration whose era has ended', () => {
    expect(decideHealth(registrationFacts({ mortalUntilBlock: 90 }))).toEqual({
      do: 'remove',
    });
  });

  it('B7 waits while a registration can still be included', () => {
    expect(decideHealth(registrationFacts({ mortalUntilBlock: 110 }))).toEqual({
      do: 'wait',
      waitingFor: 'eraEnd',
      discardAtBlock: 110,
    });
  });

  it('B8 waits with no block for a legacy registration', () => {
    expect(decideHealth(registrationFacts())).toEqual({
      do: 'wait',
      waitingFor: 'eraEnd',
    });
  });

  /** Every combination of the boolean facts, with and without an era end. */
  function* allFacts(
    base: Partial<HealthFacts>,
  ): Generator<HealthFacts, void, undefined> {
    const flags = [
      'hasPending',
      'leafIndexSet',
      'awaitingSignature',
      'scanComplete',
      'proofExpired',
      'registered',
    ] as const;
    for (let mask = 0; mask < 1 << flags.length; mask++) {
      for (const mortalUntilBlock of [undefined, 50, 150]) {
        const facts = registeredFacts(base);
        flags.forEach((flag, i) => {
          facts[flag] = (mask & (1 << i)) !== 0;
        });
        if (mortalUntilBlock !== undefined) {
          facts.mortalUntilBlock = mortalUntilBlock;
        }
        yield facts;
      }
    }
  }

  it('never discards a spent state', () => {
    for (const facts of allFacts({ nullifierSpent: true })) {
      expect(['discard', 'remove']).not.toContain(decideHealth(facts).do);
    }
  });

  it('never discards or marks stale on an incomplete scan', () => {
    for (const facts of allFacts({ nullifierSpent: true })) {
      // A spent registration state (B1) needs no scan.
      if (facts.scanComplete || !facts.leafIndexSet) continue;
      expect(['discard', 'remove', 'markStale']).not.toContain(
        decideHealth(facts).do,
      );
    }
    for (const facts of allFacts({ nullifierSpent: false })) {
      if (facts.scanComplete || facts.leafIndexSet || !facts.registered) {
        continue;
      }
      expect(['discard', 'remove', 'markStale']).not.toContain(
        decideHealth(facts).do,
      );
    }
  });
});

// ============================================================================
// resolveAccountStates with fake states
// ============================================================================

const PK = '0x' + '01'.repeat(32);
const FIN = '0x' + 'f1'.repeat(32);
const FIN_NUMBER = 100;
const NOW = 1_000_000_000n;
const MAX_AGE = 172_800_000n;

const N_OLD = hex32('a1');
const N_NEW = hex32('a2');
const C_OLD = hex32('c1');
const C_PENDING = hex32('c2');
const C_SHELVED = hex32('c3');
const N_T = hex32('a3');
const C_T = hex32('c4');
const C_T_PENDING = hex32('c5');

/** A fake state, named in its bytes. */
interface Spec {
  nullifier: string;
  commitment: string;
  leafIndex?: bigint;
  /** The pending update: its commitment, and the state after a commit. */
  pending?: { commitment: string; next: string };
  /** The state after `discardPendingState`. */
  discarded?: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const bytesOf = (name: string) => base64Encode(encoder.encode(name));

let specs: Map<string, Spec>;
let frees: number;
let restores: number;
let commits: [bigint, string][];

function restoreState(stateBytes: string): AccountAssetState {
  let name = decoder.decode(base64Decode(stateBytes));
  let spec = specs.get(name);
  if (!spec) throw Object.assign(new Error('bad'), { code: 'DecodeFailed' });
  restores++;
  let leaf = spec.leafIndex;
  const move = (next: string) => {
    name = next;
    spec = specs.get(next)!;
  };
  const state = {
    nullifier: () => spec!.nullifier,
    commitment: () => spec!.commitment,
    pendingCommitment: () => spec!.pending?.commitment,
    hasPendingState: () => !!spec!.pending,
    leafIndex: () => leaf,
    commitPendingState: (index: bigint, commitment: string) => {
      if (commitment !== spec!.pending?.commitment) {
        throw Object.assign(new Error('mismatch'), {
          code: 'CommitmentMismatch',
        });
      }
      commits.push([index, commitment]);
      move(spec!.pending.next);
      leaf = index;
    },
    discardPendingState: () => {
      move(spec!.discarded!);
      return true;
    },
    setLeafIndex: (index: bigint) => {
      leaf = index;
    },
    toBytes: () => encoder.encode(name),
    free: () => {
      frees++;
    },
  };
  return state as unknown as AccountAssetState;
}

/** A record holding the named fake state. */
function record(
  assetId: string,
  name: string,
  flags: Partial<AccountAssetStateRecord> = {},
): AccountAssetStateRecord {
  const spec = specs.get(name)!;
  return {
    version: 1,
    accountPublicKey: PK,
    assetId,
    stateBytes: bytesOf(name),
    leafIndex: spec.leafIndex?.toString() ?? null,
    updatedAt: 1,
    ...flags,
  };
}

/** In-memory storage, and the chain's answers. */
function setup(records: AccountAssetStateRecord[]) {
  const store = new Map(records.map((r) => [r.assetId, r]));
  const chain = {
    spent: new Set<string>(),
    leaves: new Map<string, bigint>(),
    scanComplete: true,
    /** Overrides where the scan read down to. */
    readFrom: undefined as bigint | undefined,
    registered: new Set<string>(),
    /** Root block → its timestamp; absent = pruned. */
    roots: new Map<number, bigint>(),
  };
  querySpent.mockImplementation(async ({ nullifiers }) => {
    return new Map(nullifiers.map((n) => [n, chain.spent.has(n)]));
  });
  findLeaves.mockImplementation(async ({ commitments, fromLeafIndex }) => ({
    found: new Map(
      commitments
        .filter((c) => chain.leaves.has(c))
        .map((c) => [c, chain.leaves.get(c)!]),
    ),
    complete: chain.scanComplete,
    // An incomplete scan stopped above every leaf a test record needs.
    readFrom:
      chain.readFrom ?? (chain.scanComplete ? fromLeafIndex : 1n << 40n),
  }));

  const at = vi.fn(async (hash: string) => ({
    hash,
    query: {
      timestamp: { now: async () => ({ toBigInt: () => NOW }) },
      confidentialAssets: {
        accountAssetRegistrations: {
          multi: vi.fn(async (keys: [string, number][]) =>
            keys.map(([, assetId]) => ({
              isTrue: chain.registered.has(String(assetId)),
            })),
          ),
        },
        accountCurveTreeRoots: vi.fn(async (block: number) => {
          const ts = chain.roots.get(block);
          return ts === undefined
            ? { isNone: true }
            : {
                isNone: false,
                unwrap: () => ({
                  timestamp: { timestamp: { toBigInt: () => ts } },
                }),
              };
        }),
      },
    },
  }));
  const polkadotApi = {
    rpc: {
      chain: {
        getFinalizedHead: vi.fn(async () => ({ toHex: () => FIN })),
        getHeader: vi.fn(async () => ({
          number: { toNumber: () => FIN_NUMBER },
        })),
      },
    },
    at,
    consts: {
      confidentialAssets: {
        maxAccountCurveTreeRootAge: { toBigInt: () => MAX_AGE },
      },
    },
  } as unknown as ApiPromise;

  const persistState = vi.fn((r: AccountAssetStateRecord) => {
    store.set(r.assetId, r);
  });
  const removeState = vi.fn((_pk: string, assetId: string) => {
    store.delete(assetId);
  });
  const resolve = (assetIds?: string[]) =>
    resolveAccountStates({
      polkadotApi,
      accountPublicKey: PK,
      assetIds,
      listStates: () => [...store.values()],
      readState: (_pk, assetId) => store.get(assetId) ?? null,
      persistState,
      removeState,
      restoreState,
    });
  return { store, chain, at, polkadotApi, persistState, removeState, resolve };
}

beforeEach(() => {
  frees = 0;
  restores = 0;
  commits = [];
  querySpent.mockReset();
  findLeaves.mockReset();
  specs = new Map<string, Spec>([
    // S0, committed at leaf 4, with a pending update to S1.
    [
      'S0+P',
      {
        nullifier: N_OLD,
        commitment: C_OLD,
        leafIndex: 4n,
        pending: { commitment: C_PENDING, next: 'S1' },
        discarded: 'S0',
      },
    ],
    // S0 with another pending update (the shelved one), to S1'.
    [
      'S0+Q',
      {
        nullifier: N_OLD,
        commitment: C_OLD,
        leafIndex: 4n,
        pending: { commitment: C_SHELVED, next: "S1'" },
        discarded: 'S0',
      },
    ],
    ['S0', { nullifier: N_OLD, commitment: C_OLD, leafIndex: 4n }],
    ['S1', { nullifier: N_NEW, commitment: C_PENDING, leafIndex: 9n }],
    ["S1'", { nullifier: N_NEW, commitment: C_SHELVED, leafIndex: 7n }],
    // Another asset's state, committed at leaf 300, with a pending update.
    [
      'T0+P',
      {
        nullifier: N_T,
        commitment: C_T,
        leafIndex: 300n,
        pending: { commitment: C_T_PENDING, next: 'T0+P' },
        discarded: 'T0+P',
      },
    ],
  ]);
});

const SIGNED_TX = {
  kind: 'AssetMinting' as const,
  rootBlock: 90,
  mortalUntilBlock: 100,
};

describe('resolveAccountStates', () => {
  it('commits a landed pending update at the leaf found on chain and clears the flags', async () => {
    const env = setup([
      record('1', 'S0+P', { pendingUnknown: true, pendingTx: SIGNED_TX }),
    ]);
    env.chain.spent.add(N_OLD);
    env.chain.leaves.set(C_PENDING, 9n);

    const [report] = await env.resolve();
    expect(commits).toEqual([[9n, C_PENDING]]);
    expect(report).toMatchObject({
      status: 'current',
      resolution: 'committed',
      leafIndex: '9',
    });
    const saved = env.store.get('1')!;
    expect(saved.leafIndex).toBe('9');
    expect(saved.stateBytes).toBe(bytesOf('S1'));
    expect(saved.pendingUnknown).toBeUndefined();
    expect(saved.pendingTx).toBeUndefined();
    expect(saved.shelved).toBeUndefined();
  });

  it('shelves the discarded bytes when only the era has ended', async () => {
    const env = setup([
      record('1', 'S0+P', { pendingUnknown: true, pendingTx: SIGNED_TX }),
    ]);
    env.chain.roots.set(90, NOW - 1000n);

    const [report] = await env.resolve();
    expect(report).toMatchObject({
      status: 'current',
      resolution: 'discarded',
    });
    const saved = env.store.get('1')!;
    expect(saved.stateBytes).toBe(bytesOf('S0'));
    expect(saved.pendingUnknown).toBeUndefined();
    expect(saved.pendingTx).toBeUndefined();
    expect(saved.shelved).toHaveLength(1);
    expect(saved.shelved![0]).toMatchObject({
      stateBytes: bytesOf('S0+P'),
      commitment: C_PENDING,
      kind: 'AssetMinting',
      rootBlock: 90,
    });
  });

  it('does not shelve when the proof has expired', async () => {
    const env = setup([
      record('1', 'S0+P', { pendingUnknown: true, pendingTx: SIGNED_TX }),
    ]);
    // Root 90 is pruned.
    const [report] = await env.resolve();
    expect(report.resolution).toBe('discarded');
    expect(env.store.get('1')!.shelved).toBeUndefined();
  });

  it('treats an absent root at the finalized block as expired', async () => {
    // The boundary: the root block is the finalized block itself, so an absent root was pruned.
    const env = setup([
      record('1', 'S0+P', {
        pendingUnknown: true,
        pendingTx: {
          ...SIGNED_TX,
          rootBlock: FIN_NUMBER,
          mortalUntilBlock: 140,
        },
      }),
    ]);
    const [report] = await env.resolve();
    expect(report).toMatchObject({
      resolution: 'discarded',
      discardReason: 'proofExpired',
    });
    expect(env.store.get('1')!.shelved).toBeUndefined();
  });

  it('says a never-signed discard was never signed, even with an older shelf entry', async () => {
    const env = setup([
      record('1', 'S0+P', {
        pendingUnknown: true,
        awaitingSignature: true,
        pendingTx: { kind: 'AssetMinting', rootBlock: 90 },
        shelved: [
          {
            stateBytes: bytesOf('S0+Q'),
            commitment: C_SHELVED,
            kind: 'SenderAffirmation',
            rootBlock: 90,
            shelvedAt: 1,
          },
        ],
      }),
    ]);
    env.chain.roots.set(90, NOW - 1000n);
    const [report] = await env.resolve();
    expect(report).toMatchObject({
      resolution: 'discarded',
      discardReason: 'neverSigned',
    });
    // The older entry stays; nothing new is shelved.
    expect(env.store.get('1')!.shelved).toHaveLength(1);
  });

  it('shelves an update refused before finality, and heals it if it lands after all', async () => {
    const flagged = record('1', 'S0+Q', {
      pendingUnknown: true,
      pendingTx: { ...SIGNED_TX, kind: 'SenderAffirmation' },
    });
    const refuse = (beforeFinality: boolean) => {
      const state = restoreState(flagged.stateBytes);
      try {
        return settleRecord(flagged, state, {
          kind: 'refused',
          error: 'ExtrinsicFailed',
          ...(beforeFinality ? { beforeFinality: true } : {}),
        }).record;
      } finally {
        state.free();
      }
    };

    // Refused at finality: discarded, nothing shelved.
    expect(refuse(false).shelved).toBeUndefined();

    // Refused in a block not finalized yet: discarded, and the update shelved.
    const settled = refuse(true);
    expect(settled.stateBytes).toBe(bytesOf('S0'));
    expect(settled.pendingUnknown).toBeUndefined();
    expect(settled.shelved).toEqual([
      expect.objectContaining({
        stateBytes: bytesOf('S0+Q'),
        commitment: C_SHELVED,
        kind: 'SenderAffirmation',
        rootBlock: 90,
      }),
    ]);

    // The block was retracted and the extrinsic succeeded on another fork.
    const env = setup([settled]);
    env.chain.roots.set(90, NOW - 1000n);
    env.chain.spent.add(N_OLD);
    env.chain.leaves.set(C_SHELVED, 7n);
    const [report] = await env.resolve(['1']);
    expect(report.resolution).toBe('restoredAndCommitted');
    expect(report.leafIndex).toBe('7');
    const healed = env.store.get('1')!;
    expect(healed.leafIndex).toBe('7');
    expect(healed.shelved).toBeUndefined();
  });

  it('keeps an update whose root block is above the finalized head', async () => {
    // The proof was built at the best head: its root block isn't finalized, so its root is
    // absent at the finalized block without having been pruned.
    const rootBlock = FIN_NUMBER + 2;
    const env = setup([
      record('1', 'S0+P', {
        pendingUnknown: true,
        pendingTx: {
          kind: 'AssetMinting',
          rootBlock,
          mortalUntilBlock: FIN_NUMBER + 60,
        },
        shelved: [
          {
            stateBytes: bytesOf('S0+Q'),
            commitment: C_SHELVED,
            kind: 'AssetMinting',
            rootBlock,
            shelvedAt: 1,
          },
        ],
      }),
    ]);
    const before = env.store.get('1');
    const [report] = await env.resolve();
    expect(report).toMatchObject({
      status: 'pending',
      resolution: 'none',
      waitingFor: 'eraEnd',
      discardAtBlock: FIN_NUMBER + 60,
    });
    // Nothing discarded, and the shelf entry is not pruned either.
    expect(env.persistState).not.toHaveBeenCalled();
    expect(env.store.get('1')).toBe(before);
  });

  it('waits while the extrinsic can still be included', async () => {
    const env = setup([
      record('1', 'S0+P', {
        pendingUnknown: true,
        pendingTx: { ...SIGNED_TX, mortalUntilBlock: 140 },
      }),
    ]);
    env.chain.roots.set(90, NOW - 1000n);
    const before = env.store.get('1');
    const [report] = await env.resolve();
    expect(report).toMatchObject({
      status: 'pending',
      waitingFor: 'eraEnd',
      discardAtBlock: 140,
    });
    expect(env.persistState).not.toHaveBeenCalled();
    expect(env.store.get('1')).toBe(before);
  });

  it('discards a legacy record only once it is older than the proof age plus an hour', async () => {
    const young = setup([
      record('1', 'S0+P', {
        pendingUnknown: true,
        updatedAt: Number(NOW - MAX_AGE),
      }),
    ]);
    expect((await young.resolve())[0]).toMatchObject({
      status: 'pending',
      waitingFor: 'proofExpiry',
      proofMaxAgeMs: Number(MAX_AGE),
    });

    const old = setup([
      record('1', 'S0+P', {
        pendingUnknown: true,
        updatedAt: Number(NOW - MAX_AGE - 3_600_001n),
      }),
    ]);
    expect((await old.resolve())[0].resolution).toBe('discarded');
    expect(old.store.get('1')!.shelved).toBeUndefined();
  });

  it('judges the leaf scan per record, and does not poll a leaf below its window', async () => {
    const env = setup([
      record('1', 'S0+P', { pendingUnknown: true, pendingTx: SIGNED_TX }),
      record('2', 'T0+P', { pendingUnknown: true, pendingTx: SIGNED_TX }),
    ]);
    env.chain.spent.add(N_OLD);
    env.chain.spent.add(N_T);
    // Leaves 200 and up were read: enough for asset 2 (above 300), not for asset 1 (above 4).
    env.chain.scanComplete = false;
    env.chain.readFrom = 200n;
    const reports = await env.resolve();
    expect(reports.find((r) => r.assetId === '1')).toMatchObject({
      status: 'pending',
      waitingFor: 'scan',
      resolution: 'none',
    });
    expect(reports.find((r) => r.assetId === '2')).toMatchObject({
      status: 'stale',
      resolution: 'markedStale',
    });
  });

  it('restores a shelved update that landed after it was discarded', async () => {
    const env = setup([
      record('1', 'S0', {
        shelved: [
          {
            stateBytes: bytesOf('S0+Q'),
            commitment: C_SHELVED,
            kind: 'SenderAffirmation',
            rootBlock: 90,
            shelvedAt: 1,
          },
        ],
      }),
    ]);
    env.chain.spent.add(N_OLD);
    env.chain.leaves.set(C_SHELVED, 7n);
    env.chain.roots.set(90, NOW - 1000n);

    const [report] = await env.resolve();
    expect(report).toMatchObject({
      status: 'current',
      resolution: 'restoredAndCommitted',
      leafIndex: '7',
    });
    expect(commits).toEqual([[7n, C_SHELVED]]);
    const saved = env.store.get('1')!;
    expect(saved.stateBytes).toBe(bytesOf("S1'"));
    expect(saved.leafIndex).toBe('7');
    expect(saved.shelved).toBeUndefined();
  });

  it('marks a spent state without a matching leaf stale and keeps its bytes', async () => {
    const original = record('1', 'S0');
    const env = setup([original]);
    env.chain.spent.add(N_OLD);

    const [report] = await env.resolve();
    expect(report).toMatchObject({
      status: 'stale',
      resolution: 'markedStale',
      sight: { nullifier: N_OLD, nullifierSpent: true, commitment: C_OLD },
    });
    expect(env.store.get('1')).toEqual({ ...original, stale: true });
  });

  it('clears a stored stale flag when the nullifier is unspent', async () => {
    const env = setup([record('1', 'S0', { stale: true })]);
    const [report] = await env.resolve();
    expect(report).toMatchObject({ status: 'current', resolution: 'none' });
    expect(env.store.get('1')!.stale).toBeUndefined();
  });

  it('skips a state an action holds', async () => {
    const env = setup([
      record('1', 'S0+P', { pendingUnknown: true, awaitingSignature: true }),
    ]);
    let report: Awaited<ReturnType<typeof env.resolve>>[number] | undefined;
    await withStateLock(PK, '1', async () => {
      [report] = await env.resolve();
    });
    expect(report).toMatchObject({ resolution: 'none' });
    expect(env.persistState).not.toHaveBeenCalled();
    expect(restores).toBe(0);
  });

  it('skips a record that changed between the snapshot and the apply step', async () => {
    const env = setup([
      record('1', 'S0+P', { pendingUnknown: true, awaitingSignature: true }),
    ]);
    const changed = record('1', 'S0+P', {
      pendingUnknown: true,
      updatedAt: 2,
    });
    querySpent.mockImplementationOnce(async ({ nullifiers }) => {
      env.store.set('1', changed);
      return new Map(nullifiers.map((n) => [n, false]));
    });
    const [report] = await env.resolve();
    expect(report.resolution).toBe('none');
    // The sight was of the old bytes: none is reported, so the UI keeps its last view.
    expect(report.sight).toBeUndefined();
    expect(env.persistState).not.toHaveBeenCalled();
    expect(env.store.get('1')).toBe(changed);
  });

  it("reports unchecked and saves nothing when the node can't be read", async () => {
    const env = setup([
      record('1', 'S0+P', { pendingUnknown: true, awaitingSignature: true }),
      record('2', 'S0'),
    ]);
    querySpent.mockRejectedValueOnce(new Error('disconnected'));
    const reports = await env.resolve();
    expect(reports).toHaveLength(2);
    for (const report of reports) {
      expect(report).toMatchObject({
        status: 'unchecked',
        resolution: 'none',
        error: 'disconnected',
      });
    }
    expect(env.persistState).not.toHaveBeenCalled();
    expect(env.removeState).not.toHaveBeenCalled();
  });

  it('checks the new nullifier after a commit (second round)', async () => {
    const env = setup([
      record('1', 'S0+P', { pendingUnknown: true, pendingTx: SIGNED_TX }),
    ]);
    env.chain.spent.add(N_OLD);
    env.chain.spent.add(N_NEW);
    env.chain.leaves.set(C_PENDING, 9n);

    const [report] = await env.resolve();
    expect(querySpent).toHaveBeenCalledTimes(2);
    expect(querySpent.mock.calls[1][0].nullifiers).toEqual([N_NEW]);
    // S1 was spent too, by an update this device doesn't hold.
    expect(report).toMatchObject({
      status: 'stale',
      resolution: 'markedStale',
    });
    expect(report.sight?.nullifier).toBe(N_NEW);
    expect(env.store.get('1')).toMatchObject({ stale: true, leafIndex: '9' });
  });

  it('frees every state it restores', async () => {
    const env = setup([
      record('1', 'S0+P', { pendingUnknown: true, pendingTx: SIGNED_TX }),
      record('2', 'S0', { stale: true }),
      record('3', 'S0+P', { pendingUnknown: true, awaitingSignature: true }),
    ]);
    env.chain.roots.set(90, NOW);
    await env.resolve();
    expect(restores).toBeGreaterThan(3);
    expect(frees).toBe(restores);
  });

  it('reads everything at the finalized block', async () => {
    const env = setup([
      record('1', 'S0+P', { pendingUnknown: true, pendingTx: SIGNED_TX }),
    ]);
    env.chain.spent.add(N_OLD);
    env.chain.leaves.set(C_PENDING, 9n);
    await env.resolve();
    expect(env.at).toHaveBeenCalled();
    expect(env.at.mock.calls.every((call) => call[0] === FIN)).toBe(true);
    for (const [params] of querySpent.mock.calls) expect(params.at).toBe(FIN);
    for (const [params] of findLeaves.mock.calls) {
      expect(params.at).toBe(FIN);
      expect(params.fromLeafIndex).toBe(5n);
    }
  });

  it('runs without the indexer', async () => {
    const env = setup([record('1', 'S0')]);
    const [report] = await env.resolve();
    expect(report.status).toBe('current');
  });
});

// ============================================================================
// Real wasm registration states
// ============================================================================

describe('resolveAccountStates with a real registration state', () => {
  let keys: AccountKeys;
  beforeAll(() => {
    keys = keysFromMnemonic(newMnemonic(), 0);
  });
  afterAll(() => keys.clear());

  function registrationRecord(flags: Parameters<typeof stateRecord>[2]) {
    const registration = keys.accountAssetRegistration(
      5,
      '0x' + '22'.repeat(32),
    );
    const state = registration.accountAssetState();
    try {
      return {
        record: stateRecord(
          { version: 1, accountPublicKey: PK, assetId: '5' },
          state,
          flags,
        ),
        commitment: state.commitment(),
      };
    } finally {
      state.free();
      registration.free();
    }
  }

  function realSetup(rec: AccountAssetStateRecord) {
    const env = setup([rec]);
    return {
      ...env,
      resolve: () =>
        resolveAccountStates({
          polkadotApi: env.polkadotApi,
          accountPublicKey: PK,
          listStates: () => [...env.store.values()],
          readState: (_pk, assetId) => env.store.get(assetId) ?? null,
          persistState: env.persistState,
          removeState: env.removeState,
        }),
    };
  }

  it('sets the leaf index of a registration found on chain', async () => {
    const { record: rec, commitment } = registrationRecord({
      pendingUnknown: true,
      pendingTx: { kind: 'AccountAssetRegistration', rootBlock: null },
    });
    const env = realSetup(rec);
    env.chain.registered.add('5');
    env.chain.leaves.set(commitment, 12n);

    const [report] = await env.resolve();
    expect(report).toMatchObject({
      status: 'current',
      resolution: 'leafIndexSet',
      leafIndex: '12',
    });
    expect(findLeaves.mock.calls[0][0].fromLeafIndex).toBe(0n);
    const saved = env.store.get('5')!;
    expect(saved.leafIndex).toBe('12');
    expect(saved.pendingUnknown).toBeUndefined();
    expect(readStoredState(saved).status).toBe('ok');
  });

  it('removes a registration that was never signed and is not on chain', async () => {
    const { record: rec } = registrationRecord({
      pendingUnknown: true,
      awaitingSignature: true,
      pendingTx: { kind: 'AccountAssetRegistration', rootBlock: null },
    });
    const env = realSetup(rec);
    const [report] = await env.resolve();
    expect(report).toMatchObject({
      status: 'current',
      resolution: 'removed',
      record: null,
    });
    expect(env.store.size).toBe(0);
  });
});

// ============================================================================
// assertStateCurrent
// ============================================================================

describe('assertStateCurrent', () => {
  function env(spent: boolean | Error) {
    const { polkadotApi } = setup([]);
    if (spent instanceof Error) querySpent.mockRejectedValueOnce(spent);
    else {
      querySpent.mockImplementationOnce(
        async ({ nullifiers }) => new Map(nullifiers.map((n) => [n, spent])),
      );
    }
    const persistState = vi.fn();
    const base: AccountAssetStateRecord = {
      version: 1,
      accountPublicKey: PK,
      assetId: '1',
      stateBytes: 'AA==',
      leafIndex: '4',
      updatedAt: 1,
    };
    const run = () =>
      assertStateCurrent({
        polkadotApi,
        record: base,
        state: { nullifier: () => N_OLD },
        persistState,
      });
    return { run, persistState, base };
  }

  it('passes an unspent state', async () => {
    const e = env(false);
    await expect(e.run()).resolves.toBeUndefined();
    expect(e.persistState).not.toHaveBeenCalled();
    expect(querySpent.mock.calls[0][0]).toMatchObject({
      nullifiers: [N_OLD],
      at: FIN,
    });
  });

  it('flags the record stale and throws StateStaleError for a spent one', async () => {
    const e = env(true);
    await expect(e.run()).rejects.toBeInstanceOf(StateStaleError);
    expect(e.persistState).toHaveBeenCalledWith({ ...e.base, stale: true });
  });

  it('rethrows a chain error without saving', async () => {
    const e = env(new Error('disconnected'));
    await expect(e.run()).rejects.toThrow('disconnected');
    expect(e.persistState).not.toHaveBeenCalled();
  });
});

// ============================================================================
// A proof handed over to another submitter (instant settlement drafts)
// ============================================================================

describe('a handed-over record (no era, not awaiting a signature)', () => {
  const HANDED_OVER_TX = {
    kind: 'InstantSenderAffirmation' as const,
    rootBlock: 90,
    handedOver: {
      settlementRef: hex32('e1'),
      submitter: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    },
  };
  const handedOver = () =>
    record('1', 'S0+P', { pendingUnknown: true, pendingTx: HANDED_OVER_TX });

  it('waits for the proof to expire while unspent and not expired', async () => {
    const env = setup([handedOver()]);
    env.chain.roots.set(90, NOW - 1000n);
    const [report] = await env.resolve();
    expect(report).toMatchObject({
      status: 'pending',
      resolution: 'none',
      waitingFor: 'proofExpiry',
    });
    expect(env.persistState).not.toHaveBeenCalled();
    expect(env.store.get('1')!.pendingTx?.handedOver).toEqual(
      HANDED_OVER_TX.handedOver,
    );
  });

  it('commits at the leaf found once the bundle landed', async () => {
    const env = setup([handedOver()]);
    env.chain.spent.add(N_OLD);
    env.chain.leaves.set(C_PENDING, 9n);
    const [report] = await env.resolve(['1']);
    expect(report).toMatchObject({ resolution: 'committed', leafIndex: '9' });
    const saved = env.store.get('1')!;
    expect(saved.stateBytes).toBe(bytesOf('S1'));
    expect(saved.pendingUnknown).toBeUndefined();
    expect(saved.pendingTx).toBeUndefined();
  });

  it('discards without shelving once the proof expired', async () => {
    const env = setup([handedOver()]);
    env.chain.roots.set(90, NOW - MAX_AGE - 1n);
    const [report] = await env.resolve();
    expect(report).toMatchObject({
      resolution: 'discarded',
      discardReason: 'proofExpired',
    });
    const saved = env.store.get('1')!;
    expect(saved.stateBytes).toBe(bytesOf('S0'));
    expect(saved.pendingUnknown).toBeUndefined();
    expect(saved.shelved).toBeUndefined();
  });

  it('restores a withdrawn update that landed anyway', async () => {
    // Withdrawn: no pending update, the update on the shelf.
    const env = setup([
      record('1', 'S0', {
        shelved: [
          {
            stateBytes: bytesOf('S0+Q'),
            commitment: C_SHELVED,
            kind: 'InstantSenderAffirmation',
            rootBlock: 90,
            shelvedAt: 1,
          },
        ],
      }),
    ]);
    env.chain.roots.set(90, NOW - 1000n);
    env.chain.spent.add(N_OLD);
    env.chain.leaves.set(C_SHELVED, 7n);
    const [report] = await env.resolve(['1']);
    expect(report).toMatchObject({
      resolution: 'restoredAndCommitted',
      leafIndex: '7',
    });
    expect(env.store.get('1')!.stateBytes).toBe(bytesOf("S1'"));
  });

  it('decideHealth: the same four answers from the facts alone', () => {
    const facts = registeredFacts({ hasPending: true });
    expect(decideHealth(facts)).toEqual({
      do: 'wait',
      waitingFor: 'proofExpiry',
    });
    expect(
      decideHealth({ ...facts, nullifierSpent: true, pendingLeafIndex: 9n }),
    ).toEqual({ do: 'commit', leafIndex: 9n });
    expect(decideHealth({ ...facts, proofExpired: true })).toEqual({
      do: 'discard',
      shelve: false,
    });
    expect(
      decideHealth({
        ...facts,
        hasPending: false,
        nullifierSpent: true,
        shelvedLeaf: { entry: 0, leafIndex: 7n },
      }),
    ).toEqual({ do: 'restoreShelved', entry: 0, leafIndex: 7n });
  });
});
