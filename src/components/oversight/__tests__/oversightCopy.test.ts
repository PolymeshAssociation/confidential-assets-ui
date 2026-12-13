import { LEG_SIZE_SENTENCE } from '@/components/chain/chainSeesCopy';
import { transferGuides } from '@/data/guides/transfers';
import {
  BANNED_PHRASES,
  BANNED_PRIVACY_WORDING,
  expectCopyClean,
  stringExports,
} from '@/test/copyRules';
import { describe, expect, it } from 'vitest';
import * as copy from '../oversightCopy';
import {
  LIMIT_MODES,
  OVERSIGHT_COPY,
  cantReadLeg,
  noneReadable,
  resumedScanResult,
  roleLabel,
  scanChainIncomplete,
  scanChainOnly,
  scanResult,
} from '../oversightCopy';

function allStrings(): string[] {
  return [
    ...Object.values(OVERSIGHT_COPY),
    ...Object.values(LIMIT_MODES),
    scanChainOnly(5000),
    scanChainIncomplete(5000),
    cantReadLeg(0),
    noneReadable(12),
    scanResult(12, 1),
    resumedScanResult(0, 13),
    roleLabel('auditor'),
    roleLabel('mediator', 0),
  ];
}

describe('oversightCopy', () => {
  it('never uses a banned phrase', () => {
    expectCopyClean(allStrings(), BANNED_PHRASES);
    expectCopyClean(allStrings(), BANNED_PRIVACY_WORDING);
    expectCopyClean(stringExports(copy), BANNED_PHRASES);
  });

  it('never says "anonymous", or that the node or indexer cannot know', () => {
    for (const s of allStrings()) {
      expect(s).not.toMatch(/anonymous/i);
      expect(s).not.toMatch(
        /(node|indexer)[^.]*(cannot|can't|can’t|never) (know|see|learn|tell)/i,
      );
    }
  });

  it('chain-only mode: the discovery note does not contradict the confirm note shown under it', () => {
    // The confirm step tells the node which legs were asked for (item 8), so item 6 speaks only
    // of the first read.
    expect(scanChainOnly(5000)).toBe(
      'No indexer is available, so every open leg is read from the node, up to 5,000. All of them are asked for, so this first read does not tell the node which legs your key can read.',
    );
    expect(OVERSIGHT_COPY.confirm).toContain(
      'Whoever runs the node can see which legs were asked for.',
    );
  });

  it('the party lookup says what the node learns', () => {
    expect(OVERSIGHT_COPY.partiesLookupNote).toBe(
      'This asks the node for the account and identity behind these two keys. Whoever runs the node learns which keys were asked about.',
    );
  });

  it('reuses the leg-size sentence of chainSeesCopy', () => {
    expect(OVERSIGHT_COPY.legSize).toBe(LEG_SIZE_SENTENCE);
  });

  it('fills the numbers', () => {
    expect(scanChainOnly(5000)).toContain('up to 5,000');
    expect(scanChainIncomplete(5000)).toBe(
      'The chain holds more than 5,000 open legs. This list covers the first 5,000.',
    );
    expect(noneReadable(3)).toBe('Your key can read none of the 3 open legs.');
    expect(resumedScanResult(0, 13)).toBe(
      'Tested 0 legs added since the last scan. Your key can read 13 open legs.',
    );
    expect(resumedScanResult(1, 1)).toBe(
      'Tested 1 leg added since the last scan. Your key can read 1 open leg.',
    );
    expect(cantReadLeg(1)).toBe("Leg 1: this key can't read this leg.");
    expect(roleLabel('mediator', 1)).toBe('Mediator 2');
  });

  it("the guide's Auditing and Mediating entry uses the console's sentences verbatim", () => {
    const guide = transferGuides.find(
      (g) => g.id === 'auditing-and-mediating',
    )!;
    const text = [
      guide.description,
      ...(guide.steps ?? []).flatMap((s) => [s.description, s.tip ?? '']),
      ...(guide.sections ?? []).flatMap((s) => [s.description, s.info ?? '']),
    ].join(' ');
    // Item 1 opens with the selling point's lead instead (sellingPoints.test.ts).
    expect(guide.description).toContain(
      'Every transfer leg of that asset is also encrypted for their keys.',
    );
    for (const key of [
      'roles',
      'rotation',
      'scanIndexer',
      'memory',
      'limitSearch',
      'decisionProof',
      'decisionPublic',
      'decisionSigner',
    ] as const) {
      expect(text, key).toContain(OVERSIGHT_COPY[key]);
    }
    expect(text).not.toMatch(BANNED_PHRASES);
  });
});
