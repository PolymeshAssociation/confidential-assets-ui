import { describe, expect, it } from 'vitest';
import { instantSettlementRefusalNotice } from '../instantSettlementRefusal';

describe('instantSettlementRefusalNotice', () => {
  const effects: [string, string, RegExp][] = [
    ['InvalidProof', 'none', /built for the account that signs/],
    ['NullifierAlreadyUsed', 'resync', /already spent by another transaction/],
    ['CurveTreeRootNotFound', 'rebuild', /Settle instantly again/],
    [
      'BatchedSettlementInvalidLegRefs',
      'rebuild',
      /acceptance from every mediator/,
    ],
    ['AssetIsFrozen', 'none', /was frozen/],
    ['SettlementAlreadyExists', 'refresh', /already on chain/],
  ];

  for (const [name, effect, message] of effects) {
    it(`maps ${name}, with and without its pallet`, () => {
      for (const n of [name, `ConfidentialAssets.${name}`]) {
        const notice = instantSettlementRefusalNotice(n, 'fallback');
        expect(notice.effect).toBe(effect);
        expect(notice.message).toMatch(message);
      }
    });
  }

  it('InvalidProof also names a freeze while the proofs were built', () => {
    expect(instantSettlementRefusalNotice('InvalidProof', 'x').message).toMatch(
      /keys changed, or it was frozen, while the proofs were built/,
    );
  });

  it('uses the chain error copy, else the fallback, for anything else', () => {
    expect(instantSettlementRefusalNotice('MissingRequiredClaim', 'x')).toEqual(
      {
        message: 'A required claim is missing for this account.',
        effect: 'none',
      },
    );
    expect(instantSettlementRefusalNotice('Whatever', 'the fallback')).toEqual({
      message: 'the fallback',
      effect: 'none',
    });
  });

  it('a draft’s bundle: InvalidProof says the proofs stay handed over, NullifierAlreadyUsed asks for a new proof', () => {
    const invalid = instantSettlementRefusalNotice('InvalidProof', 'x', {
      draft: true,
    });
    expect(invalid.message).toMatch(
      /Every party keeps its proof handed over: the same proofs can be bundled again once the wrong one is replaced\.$/,
    );
    expect(
      instantSettlementRefusalNotice('NullifierAlreadyUsed', 'x', {
        draft: true,
      }),
    ).toEqual({
      message:
        'A party’s balance was updated by another transaction after it built its proof. Ask each party to check, and collect a new proof from that one.',
      effect: 'resync',
    });
    expect(
      instantSettlementRefusalNotice('CurveTreeRootNotFound', 'x', {
        draft: true,
      }).effect,
    ).toBe('rebuild');
  });
});
