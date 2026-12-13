import type { LegStatus } from '@/types/settlement';
import { describe, expect, it } from 'vitest';
import {
  canSettleNow,
  partyView,
  revertLabel,
  revertOffer,
} from '../legActions';

describe('canSettleNow', () => {
  it('offers settle-now only for the last pending affirmation of a pending settlement', () => {
    const base = {
      settlementStatus: 'Pending',
      pendingAffirmations: 1,
      partyStatus: 'Pending' as LegStatus,
    };
    expect(canSettleNow(base)).toBe(true);
    expect(canSettleNow({ ...base, pendingAffirmations: 2 })).toBe(false);
    expect(canSettleNow({ ...base, partyStatus: 'Affirmed' })).toBe(false);
    expect(canSettleNow({ ...base, settlementStatus: 'Executed' })).toBe(false);
    expect(
      canSettleNow({
        settlementStatus: undefined,
        pendingAffirmations: undefined,
        partyStatus: undefined,
      }),
    ).toBe(false);
  });
});

describe('revertOffer', () => {
  it('offers reject on a pending settlement and release on a rejected one, only to a party that affirmed', () => {
    const rows: [
      string | undefined,
      LegStatus | undefined,
      string | undefined,
    ][] = [
      ['Pending', 'Pending', undefined],
      ['Pending', 'Affirmed', 'reject'],
      ['Rejected', 'Affirmed', 'release'],
      ['Rejected', 'Pending', undefined],
      ['Executed', 'Affirmed', undefined],
      ['Pending', 'Finalized', undefined],
      ['Rejected', 'Finalized', undefined],
      ['Executed', 'Finalized', undefined],
      ['Finalized', 'Affirmed', undefined],
      [undefined, 'Affirmed', undefined],
      ['Pending', undefined, undefined],
    ];
    for (const [settlementStatus, partyStatus, offer] of rows) {
      expect(
        revertOffer({ settlementStatus, partyStatus }),
        `${settlementStatus} ${partyStatus}`,
      ).toBe(offer);
    }
  });

  it('labels the offer by role', () => {
    expect(revertLabel('sender', 'reject')).toBe('Cancel transfer');
    expect(revertLabel('sender', 'release')).toBe('Revert affirmation');
    expect(revertLabel('receiver', 'reject')).toBe('Reject transfer');
    expect(revertLabel('receiver', 'release')).toBe('Release affirmation');
  });
});

describe('partyView', () => {
  const ENC = '0x' + 'aa'.repeat(32);
  const ACCOUNT = '0x' + 'bb'.repeat(32);
  const DID = '0x' + 'cc'.repeat(32);
  const done = (accountPublicKey: string | null, did: string | null) => ({
    status: 'done' as const,
    account: { encryptionKey: ENC, accountPublicKey, did },
  });
  const local = [{ name: 'Alice key', account: ACCOUNT, encryption: ENC }];

  it('a hidden party stays hidden whatever else is known', () => {
    expect(
      partyView({
        encryptionKey: null,
        lookup: done(ACCOUNT, DID),
        localKeys: local,
      }),
    ).toEqual({ kind: 'hidden' });
  });

  it('uses a local key without a lookup', () => {
    expect(
      partyView({
        encryptionKey: ENC.toUpperCase().replace('0X', '0x'),
        lookup: undefined,
        localKeys: [{ ...local[0], did: DID }],
      }),
    ).toMatchObject({
      kind: 'known',
      accountPublicKey: ACCOUNT,
      did: DID,
      localName: 'Alice key',
    });
  });

  it('shows the looked-up account and identity', () => {
    expect(
      partyView({
        encryptionKey: ENC,
        lookup: done(ACCOUNT, DID),
        localKeys: [],
      }),
    ).toEqual({
      kind: 'known',
      encryptionKey: ENC,
      accountPublicKey: ACCOUNT,
      did: DID,
    });
    expect(
      partyView({ encryptionKey: ENC, lookup: undefined, localKeys: [] }),
    ).toEqual({ kind: 'loading', encryptionKey: ENC });
  });

  it('a key not asked about is not looked up; a stored key still is shown', () => {
    expect(
      partyView({
        encryptionKey: ENC,
        lookup: done(ACCOUNT, DID),
        localKeys: [],
        requested: false,
      }),
    ).toEqual({ kind: 'notLookedUp', encryptionKey: ENC });
    expect(
      partyView({
        encryptionKey: ENC,
        lookup: undefined,
        localKeys: local,
        requested: false,
      }),
    ).toMatchObject({ kind: 'known', localName: 'Alice key' });
  });

  it('reports a failed lookup as failed, not as unregistered', () => {
    expect(
      partyView({
        encryptionKey: ENC,
        lookup: { status: 'failed' },
        localKeys: [],
      }),
    ).toEqual({ kind: 'failed', encryptionKey: ENC });
  });

  it('shows an unregistered key as known with null account', () => {
    expect(
      partyView({
        encryptionKey: ENC,
        lookup: done(null, null),
        localKeys: [],
      }),
    ).toEqual({
      kind: 'known',
      encryptionKey: ENC,
      accountPublicKey: null,
      did: null,
    });
  });
});
