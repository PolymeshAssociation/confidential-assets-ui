import { describe, expect, it, vi } from 'vitest';
import type { DartApi, DecryptedLegValues } from '../../dartApi';
import { decryptEncryptedLegLazily } from '../decryptSettlement';
import { NotInvolvedInLegError } from '../settlementHelpers';

const LEG_BYTES = new Uint8Array([1, 2, 3]);

const decrypted = (
  role: DecryptedLegValues['role'],
  roleIndex?: number,
): DecryptedLegValues => ({
  role,
  ...(roleIndex !== undefined ? { roleIndex } : {}),
  sender: '0xenc',
  assetId: 1,
  amount: 5n,
});

/** A stub DartApi: the party decryption and the key-holder decryption return what is given. */
function fakeDart(opts: {
  party?: DecryptedLegValues;
  keyHolder?: DecryptedLegValues;
}) {
  return {
    decryptLegAsParty: vi.fn(async () =>
      opts.party ? { leg: opts.party, ownEncryptionKey: '0xenc' } : null,
    ),
    decryptLegAsKeyHolder: vi.fn(async () => opts.keyHolder ?? null),
  } satisfies Pick<DartApi, 'decryptLegAsParty' | 'decryptLegAsKeyHolder'>;
}

describe('decryptEncryptedLegLazily', () => {
  it("doesn't read the bounds for a party", async () => {
    const resolveBounds = vi.fn();
    const dart = fakeDart({ party: decrypted('Sender') });
    const result = await decryptEncryptedLegLazily(0, LEG_BYTES, dart, {
      resolveBounds,
    });
    expect(result.leg.roles).toEqual(['sender']);
    expect(result.leg.receiverEncryptionKey).toBeNull();
    expect(resolveBounds).not.toHaveBeenCalled();
    expect(dart.decryptLegAsKeyHolder).not.toHaveBeenCalled();
  });

  it('reads the bounds once for a key holder and passes them on', async () => {
    const resolveBounds = vi.fn(async () => ({
      maxAmount: 1000n,
      maxAssetId: 12,
    }));
    const dart = fakeDart({ keyHolder: decrypted('Mediator', 2) });
    const result = await decryptEncryptedLegLazily(0, LEG_BYTES, dart, {
      resolveBounds,
    });
    expect(resolveBounds).toHaveBeenCalledTimes(1);
    expect(dart.decryptLegAsKeyHolder).toHaveBeenCalledWith({
      legBytes: LEG_BYTES,
      maxAmount: 1000n,
      maxAssetId: 12,
    });
    expect(result.leg.mediatorIndex).toBe(2);
    expect(result.decryptedAs).toBe('mediator');
  });

  it('throws NotInvolvedInLegError for an outsider', async () => {
    await expect(
      decryptEncryptedLegLazily(0, LEG_BYTES, fakeDart({}), {
        maxAmount: null,
      }),
    ).rejects.toBeInstanceOf(NotInvolvedInLegError);
  });
});
