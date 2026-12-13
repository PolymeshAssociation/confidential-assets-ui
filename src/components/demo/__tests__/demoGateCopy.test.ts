import type { DemoGateReason } from '@/services/chainKind';
import { BANNED_PRIVACY_WORDING, expectCopyClean } from '@/test/copyRules';
import { describe, expect, it } from 'vitest';
import { DEMO_GATE_COPY, demoGateSentence } from '../demoGateCopy';

const REASONS: DemoGateReason[] = [
  'not-dev-build',
  'public-network',
  'not-development-chain',
  'not-dev-runtime',
  'not-local-node',
  'no-alice',
];

describe('demoGateCopy', () => {
  it('has one sentence for every reason', () => {
    expect(Object.keys(DEMO_GATE_COPY).sort()).toEqual([...REASONS].sort());
    for (const r of REASONS) expect(demoGateSentence(r)).toMatch(/\S.*[.]$/);
  });

  it('never uses a banned phrase', () => {
    expectCopyClean(Object.values(DEMO_GATE_COPY), BANNED_PRIVACY_WORDING);
  });
});
