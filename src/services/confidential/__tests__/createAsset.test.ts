import { TransactionError } from '@/services/transaction/outcome';
import { extrinsicFailed, fakeApi } from '@/test/fakeEvents';
import { newKeys, publicKeysOf } from '@/test/keys';
import type { ApiPromise } from '@polkadot/api';
import { describe, expect, it, vi } from 'vitest';
import { MissingRoleClaimError, createConfidentialAsset } from '../createAsset';

// The key arguments read the chain; not what these tests are about.
vi.mock('../assetKeys', () => ({
  buildAssetKeyArgs: vi.fn(async () => ({ mediatorKeys: {}, auditorKeys: {} })),
}));

const keys = newKeys();
const AUDITOR = publicKeysOf(keys).encryptionPublicKey;
keys.clear();

const api = {
  ...(fakeApi() as unknown as Record<string, unknown>),
  tx: { confidentialAssets: { createAsset: () => ({}) } },
} as unknown as ApiPromise;

/** Creates an asset whose transaction `submitTransaction` refuses with `thrown`. */
const create = (thrown: unknown) =>
  createConfidentialAsset({
    name: 'Refused',
    symbol: 'RFSD',
    decimals: 0,
    auditors: [AUDITOR],
    mediators: [],
    metadata: { assetType: 'Equity' },
    polkadotApi: api,
    submitTransaction: vi.fn(async () => {
      throw thrown;
    }),
  });

describe('createConfidentialAsset refusals', () => {
  it('maps an included MissingRequiredClaim to MissingRoleClaimError', async () => {
    const refusal = new TransactionError(
      { stage: 'included', events: [extrinsicFailed('MissingRequiredClaim')] },
      'Refused',
    );
    const err = await create(refusal).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MissingRoleClaimError);
    expect((err as Error).cause).toBe(refusal);
  });

  it('rethrows another refusal, and a MissingRequiredClaim never sent, as they are', async () => {
    const other = new TransactionError(
      { stage: 'included', events: [extrinsicFailed('InvalidProof')] },
      'Refused',
    );
    expect(await create(other).catch((e: unknown) => e)).toBe(other);
    const notSent = new TransactionError({
      stage: 'notSent',
      error: 'MissingRequiredClaim',
    });
    expect(await create(notSent).catch((e: unknown) => e)).toBe(notSent);
  });
});
