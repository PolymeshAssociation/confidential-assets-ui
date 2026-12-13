import { describe, expect, it } from 'vitest';
import { accessControlLimitErrors } from '../accessControlValidation';
import type { AccessControlValues } from '../types';

const limits = { maxAuditors: 2, maxMediators: 2, maxEncryptionKeys: 3 };
const values = (
  over: Partial<AccessControlValues> = {},
): AccessControlValues => ({
  selectedAuditorKeys: [],
  selectedMediatorKeys: [],
  auditors: [],
  mediators: [],
  ...over,
});

describe('accessControlLimitErrors', () => {
  it('needs one auditor or mediator, then checks each maximum and the combined one', () => {
    expect(accessControlLimitErrors(values(), limits)).toEqual({
      auditors: 'At least one auditor or mediator is required',
    });
    expect(
      accessControlLimitErrors(
        values({ selectedAuditorKeys: ['a', 'b'], auditors: ['c'] }),
        limits,
      ),
    ).toEqual({ auditors: 'Maximum 2 auditors allowed' });
    expect(
      accessControlLimitErrors(values({ mediators: ['a', 'b', 'c'] }), {
        ...limits,
        maxEncryptionKeys: 5,
      }),
    ).toEqual({ mediators: 'Maximum 2 mediators allowed' });
    expect(
      accessControlLimitErrors(
        values({ auditors: ['a', 'b'], selectedMediatorKeys: ['c', 'd'] }),
        limits,
      ),
    ).toEqual({
      auditors: 'Combined auditors and mediators cannot exceed 3 (chain limit)',
    });
    expect(
      accessControlLimitErrors(values({ auditors: ['a'] }), limits),
    ).toEqual({});
  });
});
