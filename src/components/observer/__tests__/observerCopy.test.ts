import { BOUNDARY, lagNote } from '@/components/indexer/indexerCopy';
import type { IndexerStatusView } from '@/context/indexer/IndexerContext';
import {
  BANNED_PHRASES,
  BANNED_PRIVACY_WORDING,
  expectCopyClean,
} from '@/test/copyRules';
import { describe, expect, it } from 'vitest';
import {
  OBSERVER_COPY,
  assetsLine,
  decryptedWith,
  listLagNote,
  readReason,
} from '../observerCopy';

function allStrings(): string[] {
  return [
    ...Object.values(OBSERVER_COPY),
    decryptedWith('Alias'),
    assetsLine(),
    readReason('auditor')!,
    readReason('mediator')!,
  ];
}

describe('observerCopy', () => {
  it('has a sentence for every key', () => {
    for (const [key, value] of Object.entries(OBSERVER_COPY)) {
      expect(value, key).toMatch(/\S.*[.]$/);
    }
    expect(readReason('sender')).toBeNull();
    expect(readReason('receiver')).toBeNull();
  });

  it('never uses a banned phrase', () => {
    expectCopyClean(allStrings(), BANNED_PRIVACY_WORDING);
    expectCopyClean(allStrings(), BANNED_PHRASES);
  });

  it('starts the assets line with the indexer Browse line, verbatim', () => {
    expect(assetsLine().startsWith(BOUNDARY.browse)).toBe(true);
  });

  it('uses the indexer lag line unchanged', () => {
    const behind: IndexerStatusView = {
      state: 'ready',
      version: '20.0.0',
      lastProcessedHeight: 90,
      finalizedNumber: 100,
      blocksBehind: 10,
      approxMs: 60_000,
      level: 'behind',
      checkedAt: 0,
    };
    expect(listLagNote(behind)).toBe(lagNote(behind));
    expect(listLagNote({ state: 'checking' })).toBeNull();
  });

  it('names the key that decrypted', () => {
    expect(decryptedWith('Demo: Auditor')).toContain('Demo: Auditor');
  });
});
