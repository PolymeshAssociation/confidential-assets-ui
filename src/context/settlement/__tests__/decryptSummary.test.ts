import type { DecryptedLegResult } from '@/types/settlement';
import { describe, expect, it } from 'vitest';
import { decryptSummary } from '../decryptSummary';

const LOCKED = 'The confidential keys were locked. Unlock and try again.';
const success = (legId: number) =>
  ({
    status: 'success',
    legId,
    leg: {},
    roles: [],
  }) as unknown as DecryptedLegResult;

describe('decryptSummary', () => {
  it('is complete and green when every leg decrypted or was not ours', () => {
    expect(
      decryptSummary(2, [success(0), { status: 'not-involved', legId: 1 }]),
    ).toEqual({
      title: 'Decryption complete',
      message: 'Decrypted 1 of 2 legs (1 not involved)',
      color: 'green',
    });
  });

  it('is incomplete, not green, with the lock reason, when a lock stopped the batch', () => {
    expect(
      decryptSummary(4, [
        success(0),
        { status: 'failed', legId: 1, error: LOCKED },
      ]),
    ).toEqual({
      title: 'Decryption incomplete',
      message: `Decrypted 1 of 4 legs (1 failed, 2 not read). ${LOCKED}`,
      color: 'yellow',
    });
  });

  it('is failed and red when no leg decrypted', () => {
    expect(
      decryptSummary(3, [{ status: 'failed', legId: 0, error: LOCKED }]),
    ).toEqual({
      title: 'Decryption failed',
      message: `Decrypted 0 of 3 legs (1 failed, 2 not read). ${LOCKED}`,
      color: 'red',
    });
  });
});
