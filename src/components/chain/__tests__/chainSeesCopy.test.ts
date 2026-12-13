import {
  CHAIN_CALLS,
  LEG_PROOF_CALLS,
} from '@/services/confidential/chainRecord';
import {
  BANNED_PHRASES,
  expectCopyClean,
  stringExports,
} from '@/test/copyRules';
import { describe, expect, it } from 'vitest';
import * as copy from '../chainSeesCopy';
import {
  LEG_PUBLIC,
  LEG_STORED,
  MATCH_TEXT,
  RELAYER_NOTE,
  hidden,
  inferable,
  sideOf,
  signerSentence,
  willRecord,
} from '../chainSeesCopy';

/** Every string the module can produce. */
function allStrings(): string[] {
  const out = [
    LEG_STORED,
    LEG_PUBLIC,
    RELAYER_NOTE,
    ...Object.values(MATCH_TEXT),
  ];
  for (const call of CHAIN_CALLS) {
    out.push(...hidden(call), ...hidden(call, 123), ...inferable(call));
  }
  out.push(
    signerSentence('sender'),
    signerSentence('receiver'),
    signerSentence(null),
  );
  out.push(willRecord('setAssetFrozen'), willRecord('updateAssetKeys'));
  return out;
}

describe('chainSeesCopy', () => {
  it('has both lists for every call', () => {
    for (const call of CHAIN_CALLS) {
      expect(hidden(call).length, call).toBeGreaterThan(0);
      expect(inferable(call).length, call).toBeGreaterThan(0);
    }
  });

  it('never uses a phrase that claims more than the sources support', () => {
    expectCopyClean(allStrings(), BANNED_PHRASES);
    // Also any string constant the module exports.
    expectCopyClean(stringExports(copy), BANNED_PHRASES);
    expect('An anonymous transfer').toMatch(BANNED_PHRASES);
  });

  it('a leg proof hides the asset ID, not the asset: the asset can be narrowed down', () => {
    for (const call of LEG_PROOF_CALLS) {
      for (const line of hidden(call)) {
        if (/asset/i.test(line)) expect(line, call).toMatch(/asset ID/);
      }
      expect(inferable(call).join(' ')).toMatch(/narrowed down/);
    }
  });

  it('names the root block of the spent state when known', () => {
    expect(hidden('receiverClaim', 77).join(' ')).toContain('block #77');
    expect(hidden('receiverClaim').join(' ')).not.toContain('#');
  });

  it('the signer sentence names the side, and says the signer need not be a party', () => {
    expect(signerSentence('sender')).toContain('the sender of this leg');
    expect(signerSentence('receiver')).toContain('the receiver of this leg');
    for (const side of ['sender', 'receiver', null] as const) {
      expect(signerSentence(side)).toMatch(/need not be a party/);
      expect(signerSentence(side)).toMatch(/relayer/);
    }
    expect(sideOf('instantReceiverAffirmation')).toBe('receiver');
    expect(sideOf('mintAsset')).toBeNull();
  });

  it('says plainly what minting and asset administration publish', () => {
    expect(inferable('mintAsset').join(' ')).toMatch(/amount/);
    expect(hidden('setAssetFrozen').join(' ')).toMatch(/^Nothing/);
  });
});
