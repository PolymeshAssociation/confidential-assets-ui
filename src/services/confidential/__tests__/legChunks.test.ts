import { describe, expect, it, vi } from 'vitest';
import type { ScanProgress } from '../legChunks';
import {
  assertSameLength,
  forEachLegChunk,
  legListPages,
  rolesOf,
} from '../legChunks';
import type { LegPage, LegPages, SourceLeg } from '../legSource';

const leg = (n: number): SourceLeg => ({
  settlementId: '0x' + n.toString(16).padStart(64, '0'),
  legId: 0,
  bytes: new Uint8Array([n]),
  final: true,
});
const legs = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => leg(from + i));

/** A source that gives `pages` in order and ends with `end`. */
function source(
  pages: LegPage[],
  end: { complete: boolean; lastEventId?: string } = { complete: true },
): LegPages {
  return async (onPage) => {
    for (const p of pages) await onPage(p);
    return end;
  };
}

describe('forEachLegChunk', () => {
  it('sends each page in chunks and counts every leg', async () => {
    const sizes: number[] = [];
    const progress: ScanProgress[] = [];
    const totals = await forEachLegChunk({
      pages: source([
        { legs: legs(0, 5), unreadable: 1, total: 9, cursor: 'a' },
        { legs: legs(5, 2), unreadable: 0, cursor: 'b' },
      ]),
      chunkSize: 2,
      onProgress: (p) => progress.push(p),
      onChunk: async (chunk) => {
        sizes.push(chunk.length);
        return { unreadable: chunk.length === 1 ? 1 : 0, found: 1 };
      },
    });
    expect(sizes).toEqual([2, 2, 1, 2]);
    expect(totals).toEqual({
      scanned: 8,
      unreadable: 2,
      found: 4,
      cursor: 'b',
      total: 9,
      complete: true,
    });
    // One call per chunk; no repeat after a page already reported.
    expect(progress.map((p) => p.scanned)).toEqual([3, 5, 6, 8]);
    expect(progress.at(-1)).toEqual({ scanned: 8, total: 9, found: 4 });
  });

  it('reports a page of unreadable legs only once, after it', async () => {
    const onChunk = vi.fn();
    const progress: ScanProgress[] = [];
    await forEachLegChunk({
      pages: source([{ legs: [], unreadable: 3 }]),
      chunkSize: 2,
      onProgress: (p) => progress.push(p),
      onChunk,
    });
    expect(onChunk).not.toHaveBeenCalled();
    expect(progress).toEqual([{ scanned: 3, total: undefined, found: 0 }]);
  });

  it('keeps the last cursor a page gave, and the end of a bounded source', async () => {
    const totals = await forEachLegChunk({
      pages: source(
        [
          { legs: legs(0, 1), unreadable: 0, cursor: 'a' },
          { legs: legs(1, 1), unreadable: 0 },
        ],
        { complete: false, lastEventId: 'z' },
      ),
      chunkSize: 5,
      onChunk: async () => ({ unreadable: 0, found: 0 }),
    });
    expect(totals.cursor).toBe('a');
    expect(totals.complete).toBe(false);
    expect(totals.lastEventId).toBe('z');
    expect('total' in totals).toBe(false);
  });

  it('checks the signal before each chunk', async () => {
    const controller = new AbortController();
    const onChunk = vi.fn(async () => {
      controller.abort();
      return { unreadable: 0, found: 0 };
    });
    await expect(
      forEachLegChunk({
        pages: source([{ legs: legs(0, 4), unreadable: 0 }]),
        chunkSize: 2,
        signal: controller.signal,
        onChunk,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(onChunk).toHaveBeenCalledTimes(1);
  });
});

describe('legListPages', () => {
  it('gives the list as one complete page', async () => {
    const seen: LegPage[] = [];
    const end = await legListPages(legs(0, 3))(async (p) => {
      seen.push(p);
    });
    expect(seen).toEqual([{ legs: legs(0, 3), unreadable: 0 }]);
    expect(end).toEqual({ complete: true });
  });
});

describe('assertSameLength', () => {
  it('throws when the worker answered for another number of legs', () => {
    expect(() => assertSameLength([1], [1, 2])).toThrow(
      'The worker answered for a different number of legs.',
    );
    expect(() => assertSameLength([1, 2], [3, 4])).not.toThrow();
  });
});

describe('rolesOf', () => {
  it('maps a result to the roles it gives the key', () => {
    expect(rolesOf({ ok: true, role: 'Sender' })).toEqual(['sender']);
    expect(rolesOf({ ok: true, role: 'Receiver', mediatorIndex: 0 })).toEqual([
      'receiver',
      'mediator',
    ]);
    expect(rolesOf({ ok: true })).toEqual([]);
    expect(rolesOf({ ok: false, code: 'DecodeFailed' })).toEqual([]);
  });
});
