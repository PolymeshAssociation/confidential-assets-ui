import { UI_STYLE } from '@/config/uiStyle';
import { BANNED_PRIVACY_WORDING, expectCopyClean } from '@/test/copyRules';
import { describe, expect, it } from 'vitest';
import {
  DEMO_COPY,
  STOP_SENTENCES,
  demoAmount,
  demoPrivacySentences,
  observerLook,
  roleLineText,
} from '../demoCopy';

describe('demo copy', () => {
  it('uses none of the banned privacy words', () => {
    const all = [
      ...demoPrivacySentences(),
      ...Object.values(DEMO_COPY),
      ...Object.values(STOP_SENTENCES),
    ];
    expectCopyClean(all, BANNED_PRIVACY_WORDING);
  });

  it('has twelve privacy sentences', () => {
    expect(new Set(demoPrivacySentences()).size).toBe(12);
  });

  it('gives the leg size when it is known', () => {
    expect(observerLook(1234)).toContain('one leg of 1,234 bytes');
    expect(observerLook(null)).toContain('it has one leg, its memo');
  });

  it('writes the role lines of §5.4', () => {
    expect(roleLineText({ role: 'Auditor', kind: 'not-required' })).toBe(
      'This chain requires no claim for Auditor. Nothing to grant.',
    );
    expect(
      roleLineText({ role: 'Mediator', kind: 'to-grant', actor: 'mediator' }),
    ).toBe(
      'Alice, this chain’s trusted issuer, grants Mediator to the Mediator.',
    );
    expect(
      roleLineText({ role: 'AssetCreator', kind: 'cannot', actor: 'issuer' }),
    ).toMatch(/needs a chain started with `--dev`/);
  });
});

describe('demoAmount', () => {
  it('shows both decimals, with the style grouping', () => {
    expect(demoAmount(12_500n)).toBe('125.00');
    expect(demoAmount(37_550n)).toBe('375.50');
    expect(demoAmount(1_000_000n)).toBe(
      UI_STYLE.amountGrouping ? '10,000.00' : '10000.00',
    );
    expect(demoAmount(0n)).toBe('0.00');
  });
});
