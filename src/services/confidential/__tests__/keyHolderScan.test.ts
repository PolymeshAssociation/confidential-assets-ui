import { describe, expect, it, vi } from 'vitest';
import type { KeyHolderLegResult } from '../dartApi';
import { KEY_HOLDER_CHUNK, scanKeyHolderLegs } from '../keyHolderScan';
import type { LegPage, LegPages, SourceLeg } from '../legSource';

const leg = (n: number, final = true): SourceLeg => ({
  settlementId: '0x' + n.toString(16).padStart(64, '0'),
  legId: 0,
  bytes: new Uint8Array([n % 256, n >> 8]),
  final,
  createdEventId: `${String(n).padStart(10, '0')}/0000000000`,
});

/** Pages of the given legs; each page's cursor is its last final leg. */
function pagesOf(...pages: SourceLeg[][]): LegPages {
  return async (onPage) => {
    for (const legs of pages) {
      const finals = legs.filter((l) => l.final);
      const page: LegPage = {
        legs,
        unreadable: 0,
        total: pages.flat().length,
        ...(finals.length > 0
          ? { cursor: finals[finals.length - 1].createdEventId }
          : {}),
      };
      await onPage(page);
    }
    return { complete: true };
  };
}

const n = (l: Uint8Array) => l[0] + (l[1] << 8);

function fakeDart(
  answer: (n: number, maxAssetId: number | null) => KeyHolderLegResult,
) {
  const calls: { count: number; maxAssetId: number | null }[] = [];
  const dart = {
    readLegsAsKeyHolder: vi.fn(
      async ({
        legs,
        maxAssetId,
      }: {
        legs: Uint8Array[];
        maxAssetId: number | null;
      }) => {
        calls.push({ count: legs.length, maxAssetId });
        return { results: legs.map((l) => answer(n(l), maxAssetId)) };
      },
    ),
  };
  return { dart, calls };
}

const yes = (
  role: 'Mediator' | 'Auditor',
  roleIndex = 0,
): KeyHolderLegResult => ({
  ok: true,
  read: 'yes',
  leg: {
    role,
    roleIndex,
    assetId: 3,
    amount: 5n,
    sender: '0xs',
    receiver: '0xr',
  },
});
const no: KeyHolderLegResult = { ok: true, read: 'no' };
const bounds = { maxAmount: 100n, maxAssetId: 9 };

describe('scanKeyHolderLegs', () => {
  it('keeps the matches in order, in chunks, with roles', async () => {
    const legs = Array.from({ length: 60 }, (_, i) => leg(i));
    const { dart, calls } = fakeDart((i) =>
      i === 3 ? yes('Mediator', 1) : i === 40 ? yes('Auditor') : no,
    );
    const r = await scanKeyHolderLegs({ pages: pagesOf(legs), dart, bounds });
    expect(calls.map((c) => c.count)).toEqual([
      KEY_HOLDER_CHUNK,
      KEY_HOLDER_CHUNK,
      60 - 2 * KEY_HOLDER_CHUNK,
    ]);
    expect(r.matched.map((m) => [n(m.leg.bytes), m.role, m.roleIndex])).toEqual(
      [
        [3, 'mediator', 1],
        [40, 'auditor', 0],
      ],
    );
    expect(r.matched[0].values?.amount).toBe(5n);
    expect(r.scanned).toBe(60);
    expect(r.complete).toBe(true);
  });

  it('stops the cursor at the finalized block', async () => {
    const legs = [leg(1), leg(2), leg(3, false), leg(4, false)];
    const { dart } = fakeDart(() => no);
    const r = await scanKeyHolderLegs({ pages: pagesOf(legs), dart, bounds });
    expect(r.cursor).toBe(leg(2).createdEventId);
  });

  it('re-reads maxAssetId exactly once on AssetMismatch and retries once', async () => {
    const legs = [leg(1), leg(2), leg(30), leg(31)];
    const { dart, calls } = fakeDart((i, max) =>
      i >= 30 && (max ?? 0) < 12
        ? { ok: false, code: 'AssetMismatch' }
        : i >= 30
          ? yes('Mediator')
          : no,
    );
    const reread = vi.fn(async () => 12);
    const r = await scanKeyHolderLegs({
      pages: pagesOf(legs.slice(0, 3), legs.slice(3)),
      dart,
      bounds,
      rereadMaxAssetId: reread,
    });
    expect(reread).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([
      { count: 3, maxAssetId: 9 },
      { count: 1, maxAssetId: 12 },
      { count: 1, maxAssetId: 12 },
    ]);
    expect(r.matched.map((m) => n(m.leg.bytes))).toEqual([30, 31]);
    expect(r.bounds.maxAssetId).toBe(12);
  });

  it('a leg still refused after the retry is unreadable', async () => {
    const { dart, calls } = fakeDart(() => ({
      ok: false,
      code: 'AssetMismatch',
    }));
    const r = await scanKeyHolderLegs({
      pages: pagesOf([leg(1)]),
      dart,
      bounds,
      rereadMaxAssetId: async () => 9,
    });
    expect(calls).toHaveLength(2);
    expect(r.unreadable).toBe(1);
    expect(r.matched).toEqual([]);
  });

  it('an abort between chunks throws and gives no result', async () => {
    const abort = new AbortController();
    const legs = Array.from({ length: 60 }, (_, i) => leg(i));
    const { dart } = fakeDart((i) => {
      if (i === 0) abort.abort();
      return yes('Auditor');
    });
    await expect(
      scanKeyHolderLegs({
        pages: pagesOf(legs),
        dart,
        bounds,
        signal: abort.signal,
      }),
    ).rejects.toBeDefined();
    expect(dart.readLegsAsKeyHolder).toHaveBeenCalledTimes(1);
  });

  it('throws when the worker answers for a different number of legs', async () => {
    const dart = {
      readLegsAsKeyHolder: vi.fn(async () => ({ results: [no] })),
    };
    await expect(
      scanKeyHolderLegs({ pages: pagesOf([leg(1), leg(2)]), dart, bounds }),
    ).rejects.toThrow('different number');
  });

  it('returns over-limit legs as matches without values', async () => {
    const { dart } = fakeDart((i) =>
      i === 1
        ? { ok: true, read: 'over-limit', mediatorIndex: 0 }
        : { ok: true, read: 'over-limit', partyRole: 'Receiver' },
    );
    const r = await scanKeyHolderLegs({
      pages: pagesOf([leg(1), leg(2)]),
      dart,
      bounds,
    });
    expect(
      r.matched.map(({ role, read, roleIndex, values, partyRole }) => ({
        role,
        read,
        roleIndex,
        values,
        partyRole,
      })),
    ).toEqual([
      {
        role: 'mediator',
        read: 'over-limit',
        roleIndex: 0,
        values: undefined,
        partyRole: undefined,
      },
      {
        role: 'auditor',
        read: 'over-limit',
        roleIndex: undefined,
        values: undefined,
        partyRole: 'Receiver',
      },
    ]);
  });

  it('counts unreadable legs from the page and from the worker', async () => {
    const pages: LegPages = async (onPage) => {
      await onPage({ legs: [leg(1)], unreadable: 2 });
      return { complete: false, lastEventId: 'x' };
    };
    const { dart } = fakeDart(() => ({ ok: false, code: 'DecodeFailed' }));
    const r = await scanKeyHolderLegs({ pages, dart, bounds });
    expect(r).toMatchObject({
      unreadable: 3,
      scanned: 3,
      complete: false,
      lastEventId: 'x',
    });
  });
});
