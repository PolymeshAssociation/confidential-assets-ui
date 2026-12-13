// The console scan's orchestration with injected fakes: the leg source, the node's confirmation,
// the worker and the device's storage. Each leg's bytes are one byte, `n`; the fake worker
// answers per byte.
import type { IndexerClient } from '@/services/indexer';
import { scanResumePoint } from '@/services/storage/inboxStorage';
import type { StoredOversightScan } from '@/services/storage/oversightStorage';
import {
  loadOversightScan,
  saveOversightScan,
} from '@/services/storage/oversightStorage';
import { stubLocalStorage } from '@/test/memoryStorage';
import type { ApiPromise } from '@polkadot/api';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { KeyHolderLegResult } from '../dartApi';
import type { ConfirmLeg, LegConfirmation } from '../keyHolderConfirm';
import type { LegPage, LegPages, SourceLeg } from '../legSource';

const fakes = vi.hoisted(() => ({
  pages: null as unknown as LegPages,
  indexerArgs: [] as unknown[],
  chainArgs: [] as unknown[],
  confirm: (() => {
    throw new Error('confirm not set');
  }) as (legs: ConfirmLeg[], at: string) => LegConfirmation[],
  confirmCalls: [] as { legs: ConfirmLeg[]; at: string }[],
}));

vi.mock('../finalizedBlock', () => ({
  readFinalizedBlock: vi.fn(async () => ({ hash: '0xfin', number: 100 })),
}));
vi.mock('../keyHolderAssets', () => ({
  queryMaxAssetId: vi.fn(async () => 9),
}));
vi.mock('../keyHolderConfirm', () => ({
  confirmOpenLegs: vi.fn(
    async (_api: unknown, legs: ConfirmLeg[], at: string) => {
      fakes.confirmCalls.push({ legs, at });
      return { at, confirmations: fakes.confirm(legs, at) };
    },
  ),
}));
vi.mock('../legSource', () => ({
  indexerLegPages: vi.fn((_client: unknown, opts: unknown) => {
    fakes.indexerArgs.push(opts);
    return fakes.pages;
  }),
}));
vi.mock('../chainLegScan', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../chainLegScan')>()),
  chainLegPages: vi.fn((_api: unknown, opts: unknown) => {
    fakes.chainArgs.push(opts);
    return fakes.pages;
  }),
}));

const { refreshOversightLegs, rereadOversightLeg, runOversightScan } =
  await import('../oversightScan');

const G = '0x' + '11'.repeat(32);
const A = '0x' + 'aa'.repeat(32);
const ref = (n: number) => '0x' + n.toString(16).padStart(64, '0');

const api = {
  rpc: { chain: { getBlockHash: async () => ({ toHex: () => '0xbest' }) } },
} as unknown as ApiPromise;

/** An indexer leg of settlement `s`, with bytes `[n]`, created in block `block`. */
const indexed = (s: number, n: number, block = 50): SourceLeg => ({
  settlementId: ref(s),
  legId: 0,
  bytes: new Uint8Array([n]),
  final: true,
  createdEventId: `${String(block).padStart(10, '0')}/0000000001`,
  createdBlock: block,
  createdAtMs: 1_000 + s,
  settlement: { status: 'Pending', memo: `memo ${s}`, legCount: 1 },
});

function pagesOf(legs: SourceLeg[]): LegPages {
  return async (onPage) => {
    const finals = legs.filter((l) => l.final);
    const page: LegPage = {
      legs,
      unreadable: 0,
      total: legs.length,
      ...(finals.length > 0
        ? { cursor: finals[finals.length - 1].createdEventId }
        : {}),
    };
    await onPage(page);
    return { complete: true };
  };
}

const auditor = (amount: bigint): KeyHolderLegResult => ({
  ok: true,
  read: 'yes',
  leg: {
    role: 'Auditor',
    roleIndex: 0,
    assetId: 3,
    amount,
    sender: '0xs',
    receiver: '0xr',
  },
});
const no: KeyHolderLegResult = { ok: true, read: 'no' };

/** A worker holding key A that answers per leg byte. */
function fakeDart(answers: Record<number, KeyHolderLegResult>) {
  const reads: number[][] = [];
  return {
    reads,
    dart: {
      publicKeys: vi.fn(async () => ({
        accountPublicKey: A,
        encryptionPublicKey: '0xenc',
      })),
      readLegsAsKeyHolder: vi.fn(async ({ legs }: { legs: Uint8Array[] }) => {
        reads.push(legs.map((l) => l[0]));
        return { results: legs.map((l) => answers[l[0]] ?? no) };
      }),
    },
  };
}

/** The chain holds each leg with the given bytes (`null`: no longer held). */
function chainHolds(bytesBySettlement: Record<string, number | null>) {
  return (legs: ConfirmLeg[]): LegConfirmation[] =>
    legs.map((l) => {
      const n = bytesBySettlement[l.settlementId];
      if (n === null || n === undefined) {
        return { onChain: false, bytesEqual: false };
      }
      const chainBytes = new Uint8Array([n]);
      return {
        onChain: true,
        bytesEqual: l.bytes !== undefined && l.bytes[0] === n,
        chainBytes,
        settlementStatus: 'Pending',
      };
    });
}

const scanWith = (
  dart: ReturnType<typeof fakeDart>['dart'],
  extra: Partial<Parameters<typeof runOversightScan>[0]> = {},
) =>
  runOversightScan({
    polkadotApi: api,
    client: {} as IndexerClient,
    lastProcessedHeight: 200,
    dart,
    genesisHash: G,
    accountPublicKey: A,
    maxAmount: 1000n,
    ...extra,
  });

beforeEach(() => {
  stubLocalStorage();
  fakes.indexerArgs.length = 0;
  fakes.chainArgs.length = 0;
  fakes.confirmCalls.length = 0;
});

describe('runOversightScan', () => {
  it("truth rule 2: a leg whose chain bytes differ is shown from the chain's copy, paired with the right leg", async () => {
    // Two matched legs; only the second one's chain copy differs.
    fakes.pages = pagesOf([indexed(1, 1), indexed(2, 2)]);
    fakes.confirm = chainHolds({ [ref(1)]: 1, [ref(2)]: 22 });
    const { dart, reads } = fakeDart({
      1: auditor(5n),
      2: auditor(6n),
      22: auditor(66n),
    });
    const r = await scanWith(dart);
    expect(reads).toEqual([[1, 2], [22]]);
    expect(
      r.legs.map((l) => [
        l.settlementId,
        l.values?.amount,
        l.fromChainCopy,
        l.chain.encryptedHex,
      ]),
    ).toEqual([
      [ref(1), 5n, false, '0x01'],
      [ref(2), 66n, true, '0x16'],
    ]);
    // Both keep the indexer's public details of this scan.
    expect(r.legs[1].indexed).toMatchObject({ memo: 'memo 2', legCount: 1 });
    // One confirmation for both, at the best head.
    expect(fakes.confirmCalls).toHaveLength(1);
    expect(fakes.confirmCalls[0].at).toBe('0xbest');
  });

  it("drops a leg whose chain copy is not this key's", async () => {
    fakes.pages = pagesOf([indexed(1, 1)]);
    fakes.confirm = chainHolds({ [ref(1)]: 9 });
    const { dart } = fakeDart({ 1: auditor(5n) });
    const r = await scanWith(dart);
    expect(r.legs).toEqual([]);
    expect(loadOversightScan(G, A)?.legs).toEqual([]);
  });

  it('drops a matched leg the chain no longer holds (finalized since the indexer listed it)', async () => {
    fakes.pages = pagesOf([indexed(1, 1), indexed(2, 2)]);
    fakes.confirm = chainHolds({ [ref(1)]: null, [ref(2)]: 2 });
    const { dart } = fakeDart({ 1: auditor(5n), 2: auditor(6n) });
    const r = await scanWith(dart);
    expect(r.legs.map((l) => l.settlementId)).toEqual([ref(2)]);
    expect(loadOversightScan(G, A)?.legs.map((l) => l.settlementId)).toEqual([
      ref(2),
    ]);
  });

  it('re-reads a stored leg from the chain bytes, and drops a stored leg the chain no longer holds', async () => {
    saveOversightScan(G, A, {
      version: 1,
      cursor: '0000000040/0000000001',
      scannedAt: 1,
      legs: [
        { settlementId: ref(7), legId: 0, role: 'auditor' },
        { settlementId: ref(8), legId: 0, role: 'mediator', roleIndex: 1 },
      ],
    });
    fakes.pages = pagesOf([]);
    fakes.confirm = chainHolds({ [ref(7)]: 70, [ref(8)]: null });
    const { dart, reads } = fakeDart({ 70: auditor(9n) });
    const r = await scanWith(dart);
    expect(reads).toEqual([[70]]);
    expect(r.legs).toHaveLength(1);
    expect(r.legs[0]).toMatchObject({
      settlementId: ref(7),
      read: 'yes',
      fromChainCopy: false,
      chain: { onChain: true, encryptedHex: '0x46' },
    });
    expect(r.legs[0].values?.amount).toBe(9n);
    // No indexer details for a leg this scan did not list.
    expect(r.legs[0].indexed).toBeUndefined();
    // The mediator's index is asked for its status.
    expect(fakes.confirmCalls[0].legs[1]).toMatchObject({
      settlementId: ref(8),
      mediatorIndex: 1,
    });
    // The finalized leg is gone from storage too.
    expect(loadOversightScan(G, A)?.legs).toEqual([
      { settlementId: ref(7), legId: 0, role: 'auditor', roleIndex: 0 },
    ]);
  });

  it("stores the indexer's cursor, and resumes after it", async () => {
    fakes.pages = pagesOf([indexed(1, 1, 60), indexed(2, 2, 61)]);
    fakes.confirm = chainHolds({ [ref(1)]: 1, [ref(2)]: 2 });
    const { dart } = fakeDart({ 1: auditor(5n) });
    const first = await scanWith(dart);
    expect(first.resumed).toBe(false);
    expect(fakes.indexerArgs[0]).toMatchObject({
      afterEventId: undefined,
      finalizedNumber: 100,
    });
    const saved = loadOversightScan(G, A)!;
    expect(saved.cursor).toBe('0000000061/0000000001');
    // No amount, asset or party in the record.
    expect(JSON.stringify(saved)).not.toMatch(/amount|assetId|sender/);

    fakes.pages = pagesOf([]);
    const second = await scanWith(dart);
    expect(second.resumed).toBe(true);
    expect(fakes.indexerArgs[1]).toMatchObject({
      afterEventId: '0000000061/0000000001',
    });
    // The leg matched before is still listed (from the stored record, re-read on chain).
    expect(second.legs.map((l) => l.settlementId)).toEqual([ref(1)]);
    expect(loadOversightScan(G, A)?.cursor).toBe('0000000061/0000000001');
  });

  it('chain only: reads chain storage at the finalized hash and keeps the stored cursor', async () => {
    saveOversightScan(G, A, {
      version: 1,
      cursor: '0000000040/0000000001',
      scannedAt: 1,
      legs: [],
    });
    fakes.pages = pagesOf([{ ...indexed(1, 1), settlement: undefined }]);
    fakes.confirm = chainHolds({ [ref(1)]: 1 });
    const { dart } = fakeDart({ 1: auditor(5n) });
    const r = await scanWith(dart, { client: null, chainMax: 10 });
    expect(r.source).toBe('chain');
    expect(r.max).toBe(10);
    expect(fakes.chainArgs[0]).toMatchObject({ at: '0xfin', max: 10 });
    expect(loadOversightScan(G, A)?.cursor).toBe('0000000040/0000000001');
  });

  it('saves nothing after an abort', async () => {
    const abort = new AbortController();
    fakes.pages = pagesOf([indexed(1, 1)]);
    fakes.confirm = (legs) => {
      abort.abort();
      return chainHolds({ [ref(1)]: 1 })(legs);
    };
    const { dart } = fakeDart({ 1: auditor(5n) });
    await scanWith(dart, { signal: abort.signal });
    expect(loadOversightScan(G, A)).toBeNull();
  });

  it('stops when the worker holds another key', async () => {
    fakes.pages = pagesOf([]);
    const { dart } = fakeDart({});
    await expect(
      scanWith(dart, { accountPublicKey: '0x' + 'bb'.repeat(32) }),
    ).rejects.toThrow('Another key');
  });
});

describe('scanResumePoint, as the oversight scan uses it', () => {
  const stored = (cursor: string | null): StoredOversightScan => ({
    version: 1,
    cursor,
    scannedAt: 1,
    legs: [],
  });
  it('resumes after a cursor the indexer has reached', () => {
    expect(
      scanResumePoint({
        stored: stored('0000000100/0000000002'),
        lastProcessedHeight: 100,
      }),
    ).toBe('0000000100/0000000002');
  });
  it('starts over on a reset chain, with no cursor, or with a malformed one', () => {
    expect(
      scanResumePoint({
        stored: stored('0000000101/0000000002'),
        lastProcessedHeight: 100,
      }),
    ).toBeUndefined();
    expect(
      scanResumePoint({ stored: stored(null), lastProcessedHeight: 100 }),
    ).toBeUndefined();
    expect(
      scanResumePoint({ stored: null, lastProcessedHeight: 100 }),
    ).toBeUndefined();
    expect(
      scanResumePoint({ stored: stored('nope'), lastProcessedHeight: 100 }),
    ).toBeUndefined();
  });
});

describe('rereadOversightLeg and refreshOversightLegs', () => {
  const shown = (s: number, amount: bigint) => ({
    settlementId: ref(s),
    legId: 0,
    role: 'mediator' as const,
    roleIndex: 0,
    read: 'yes' as const,
    values: {
      role: 'Mediator' as const,
      roleIndex: 0,
      assetId: 3,
      amount,
      sender: '0xs',
      receiver: '0xr',
    },
    chain: { onChain: true, settlementStatus: 'Pending' },
    fromChainCopy: false,
  });

  it('reads a leg again from the chain bytes without a limit', async () => {
    fakes.confirm = chainHolds({ [ref(1)]: 1 });
    const { dart, reads } = fakeDart({ 1: auditor(1234n) });
    const next = await rereadOversightLeg({
      polkadotApi: api,
      dart,
      leg: { ...shown(1, 0n), read: 'over-limit', values: undefined },
      bounds: { maxAmount: null, maxAssetId: 9 },
    });
    expect(reads).toEqual([[1]]);
    expect(next).toMatchObject({
      read: 'yes',
      chain: { encryptedHex: '0x01' },
    });
    expect(next?.values?.amount).toBe(1234n);
  });

  it('gives null for a leg the chain no longer holds', async () => {
    fakes.confirm = chainHolds({ [ref(1)]: null });
    expect(
      await rereadOversightLeg({ polkadotApi: api, leg: shown(1, 5n) }),
    ).toBeNull();
  });

  it("renews every given leg's chain state at one block, keeping the values read", async () => {
    fakes.confirm = (legs) =>
      legs.map((l) =>
        l.legId === 1
          ? { onChain: false, bytesEqual: false }
          : {
              onChain: true,
              bytesEqual: false,
              chainBytes: new Uint8Array([1]),
              settlementStatus: 'Rejected',
              mediatorStatus: 'Rejected',
            },
      );
    const legs = [shown(1, 5n), { ...shown(1, 6n), legId: 1 }];
    const next = await refreshOversightLegs({ polkadotApi: api, legs });
    expect(fakes.confirmCalls).toHaveLength(1);
    expect(fakes.confirmCalls[0].legs).toEqual([
      { settlementId: ref(1), legId: 0, mediatorIndex: 0 },
      { settlementId: ref(1), legId: 1, mediatorIndex: 0 },
    ]);
    expect(next[0]).toMatchObject({
      chain: { settlementStatus: 'Rejected', mediatorStatus: 'Rejected' },
    });
    expect(next[0]?.values?.amount).toBe(5n);
    expect(next[1]).toBeNull();
  });
});
