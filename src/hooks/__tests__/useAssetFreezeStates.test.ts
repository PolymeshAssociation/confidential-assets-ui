import { describe, expect, it } from 'vitest';
import { freezeIdsSignature, freezeStatesFrom } from '../useAssetFreezeStates';

describe('freezeStatesFrom', () => {
  it('freezeStatesFrom maps ids to Issuer, Root and null', () => {
    const map = freezeStatesFrom(['1', '2', '3'], ['Issuer', 'Root', null]);
    expect([...map]).toEqual([
      ['1', 'Issuer'],
      ['2', 'Root'],
      ['3', null],
    ]);
    expect(map.get('4')).toBeUndefined();
  });

  it('the signature is the same for the same ids in any order', () => {
    expect(freezeIdsSignature(['10', '2', '2'])).toBe('2,10');
    expect(freezeIdsSignature([])).toBe('');
  });
});
