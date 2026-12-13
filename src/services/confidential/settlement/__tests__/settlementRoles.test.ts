import { describe, expect, it } from 'vitest';
import { creatorRolesForLeg, mergeRoles } from '../roles';

const ME = '0x' + 'aa'.repeat(32);
const MY_ENC = '0x' + 'bb'.repeat(32);
const OTHER = '0x' + 'cc'.repeat(32);
const OTHER_ENC = '0x' + 'dd'.repeat(32);

describe('creatorRolesForLeg', () => {
  const base = {
    senderEncryptionKey: OTHER_ENC,
    receiverEncryptionKey: OTHER_ENC,
    assetMediators: [] as string[],
    assetAuditors: [] as string[],
    userPublicKey: ME,
    userEncryptionPublicKey: MY_ENC,
  };

  it('finds the sender and receiver by encryption key, whatever the case', () => {
    expect(
      creatorRolesForLeg({
        ...base,
        senderEncryptionKey: MY_ENC.toUpperCase().replace('0X', '0x'),
      }),
    ).toEqual(['sender']);
    expect(
      creatorRolesForLeg({ ...base, receiverEncryptionKey: MY_ENC.slice(2) }),
    ).toEqual(['receiver']);
  });

  it('gives a party who mediates both roles', () => {
    expect(
      creatorRolesForLeg({
        ...base,
        senderEncryptionKey: MY_ENC,
        assetMediators: [OTHER, ME],
      }),
    ).toEqual(['sender', 'mediator']);
  });

  it('adds auditor only for a non-mediator', () => {
    expect(creatorRolesForLeg({ ...base, assetAuditors: [MY_ENC] })).toEqual([
      'auditor',
    ]);
    expect(
      creatorRolesForLeg({
        ...base,
        assetAuditors: [MY_ENC],
        assetMediators: [ME],
      }),
    ).toEqual(['mediator']);
  });

  it('gives no role to an outsider', () => {
    expect(creatorRolesForLeg(base)).toEqual([]);
  });
});

describe('mergeRoles', () => {
  it('returns null when nothing is new', () => {
    expect(mergeRoles(['sender', 'mediator'], ['mediator'])).toBeNull();
    expect(mergeRoles(['sender'], [])).toBeNull();
  });
  it('appends the new roles', () => {
    expect(mergeRoles(['sender'], ['mediator', 'sender'])).toEqual([
      'sender',
      'mediator',
    ]);
  });
});
