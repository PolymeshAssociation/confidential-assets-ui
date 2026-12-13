import { BANNED_PRIVACY_WORDING } from '@/test/copyRules';
import { describe, expect, it } from 'vitest';
import { guideCategories } from '..';

/** The first sentence of each of the five selling points, as the guides open with them. */
const LEADS = [
  'In a transfer, the amount, the asset, the sender and the receiver are encrypted.',
  'Balances are stored as commitments that only the key holder can open.',
  'The issuer names auditors and mediators for each asset.',
  'Each step proves it is valid (the right asset, the agreed amount, enough balance) without revealing the numbers.',
  'One settlement can hold several legs that execute together or not at all.',
  'Your keys come back from your recovery phrase.',
  'Your balances are derived from your keys and public chain data.',
];

const guides = guideCategories.flatMap((c) => c.guides);
const OPENERS = new Set([
  'what-are-confidential-assets',
  'connecting-wallet',
  'getting-did',
  'guided-demo',
]);

describe('guides', () => {
  it('open with the selling point they serve', () => {
    for (const g of guides.filter((g) => !OPENERS.has(g.id))) {
      expect(
        LEADS.some((lead) => g.description.startsWith(lead)),
        g.id,
      ).toBe(true);
    }
  });

  it('use none of the banned privacy words', () => {
    const text = JSON.stringify(guideCategories);
    expect(text).not.toMatch(BANNED_PRIVACY_WORDING);
  });

  it('list the guided demo first', () => {
    expect(guideCategories[0].id).toBe('guided-demo');
  });

  it('link only to guides that exist', () => {
    const ids = new Set(guides.map((g) => g.id));
    for (const g of guides) {
      for (const r of g.relatedGuides ?? [])
        expect(ids.has(r), `${g.id} → ${r}`).toBe(true);
    }
  });
});
