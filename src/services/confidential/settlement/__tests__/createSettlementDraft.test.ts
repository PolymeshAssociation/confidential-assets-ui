import type { ApiPromise } from '@polkadot/api';
import { describe, expect, it, vi } from 'vitest';
import type { DartKeylessApi } from '../../dartApi';
import { createSettlementDraft } from '../createSettlementDraft';
import type { InstantSettlementLeg } from '../executeInstantSettlement';
import { InstantSettlementUnavailableError } from '../executeInstantSettlement';

const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const key = (b: string) => ({
  toJs: () => ({ accountPublicKey: '0x' + b.repeat(32) }),
});
const leg = (from: string, to: string, assetId = 1) =>
  ({
    amount: 5n,
    senderPublicKeys: key(from),
    receiverPublicKeys: key(to),
    assetState: { assetId: () => assetId },
    mediatorAccountKeys: ['0x' + 'ee'.repeat(32)],
  }) as unknown as InstantSettlementLeg;

describe('createSettlementDraft', () => {
  const dart = {
    settlementProof: vi.fn(),
    assetLeafPath: vi.fn(),
  } as unknown as DartKeylessApi;
  const base = {
    memo: 'm',
    submitter: ALICE,
    genesisHash: '0x' + '00'.repeat(32),
    polkadotApi: {} as ApiPromise,
    dart,
  };

  it('refuses a key that spends one asset state twice, before any proof', async () => {
    const err = await createSettlementDraft({
      ...base,
      legs: [leg('aa', 'bb'), leg('aa', 'cc')],
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstantSettlementUnavailableError);
    expect((err as InstantSettlementUnavailableError).reason).toBe(
      'stateUsedTwice',
    );
    expect(dart.settlementProof).not.toHaveBeenCalled();
  });

  it('refuses no legs and no submitter', async () => {
    await expect(
      createSettlementDraft({ ...base, legs: [] }),
    ).rejects.toMatchObject({ reason: 'noLegs' });
    await expect(
      createSettlementDraft({
        ...base,
        submitter: '',
        legs: [leg('aa', 'bb')],
      }),
    ).rejects.toMatchObject({ reason: 'noSigner' });
  });
});
