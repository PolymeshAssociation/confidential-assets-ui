import { TransactionError } from '@/services/transaction/outcome';
import type { TransactionResult } from '@/services/transaction/types';
import { extrinsicFailed, fakeApi } from '@/test/fakeEvents';
import { CURRENT, fakePendingState } from '@/test/fakeTx';
import { newKeys } from '@/test/keys';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import { base64Encode } from '@polkadot/util-crypto';
import type { AccountKeys } from '@polymesh/dart-wasm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { DartApi } from '../dartApi';
import { mintConfidentialAsset } from '../mintAsset';

// The chain reads of the state check and of the leaf path are not what these tests are about.
vi.mock('../stateHealth', () => ({ assertStateCurrent: vi.fn() }));
vi.mock('@/utils/curveTreeQueries', () => ({
  readAccountLeafPathInputs: vi.fn(async () => ({})),
}));

// The worker's state after a proof: a fake that holds a pending update. With `discardFails`,
// discarding it throws, so a refusal leaves the record flagged `pendingUnknown`.
const fake = vi.hoisted(() => ({ discardFails: false }));
vi.mock('../stateAfterProof', () => ({
  stateAfterProof: (sent: { free(): void }) => {
    sent.free();
    const state = fakePendingState();
    if (fake.discardFails) {
      state.discardPendingState.mockImplementation(() => {
        throw new Error('discard failed');
      });
    }
    return state;
  },
}));

const DID = '0x' + '42'.repeat(32);

/** The fake api of `fakeEvents`, with a `mintAsset` tx factory. */
function api(): ApiPromise {
  return {
    ...(fakeApi() as unknown as Record<string, unknown>),
    tx: {
      confidentialAssets: {
        mintAsset: (proof: string) => ({ method: 'mintAsset', proof }),
      },
    },
  } as unknown as ApiPromise;
}

describe('mintConfidentialAsset after a refusal', () => {
  let keys: AccountKeys;
  let record: AccountAssetStateRecord;
  let nullifier: string;

  beforeAll(() => {
    keys = newKeys();
    const registration = keys.accountAssetRegistration(7, DID);
    const state = registration.accountAssetState();
    registration.free();
    state.setLeafIndex(4n);
    nullifier = state.nullifier();
    record = {
      version: 1,
      accountPublicKey: '0x01',
      assetId: '7',
      stateBytes: base64Encode(state.toBytes()),
      leafIndex: '4',
      updatedAt: 1,
    };
    state.free();
  });

  afterAll(() => keys.clear());

  let saved: AccountAssetStateRecord[];
  let dart: DartApi;

  beforeEach(() => {
    saved = [];
    fake.discardFails = false;
    dart = {
      accountLeafPath: vi.fn(async () => ({ pathBytes: new Uint8Array([1]) })),
      assetMintingProof: vi.fn(async () => ({
        proofHex: '0x' + 'ab'.repeat(10),
        transition: { kind: 'Minting', rootBlock: 5 },
        publicValues: { nullifier, updatedCommitment: '0x' + 'cd'.repeat(32) },
        stateBytes: new Uint8Array([0]),
      })),
    } as unknown as DartApi;
  });

  const refusal = (name: string) =>
    new TransactionError(
      { stage: 'included', events: [extrinsicFailed(name)] },
      `Refused (confidentialAssets.${name})`,
    );

  const mint = (thrown: unknown) =>
    mintConfidentialAsset({
      did: DID,
      amount: 10n,
      record,
      polkadotApi: api(),
      dart,
      submitTransaction: vi.fn(async (): Promise<TransactionResult> => {
        throw thrown;
      }),
      persistState: (r) => saved.push(r),
    });

  it('flags the record stale on NullifierAlreadyUsed and rethrows the same error', async () => {
    const thrown = refusal('NullifierAlreadyUsed');
    const err = await mint(thrown).catch((e: unknown) => e);
    expect(err).toBe(thrown);
    const last = saved.at(-1)!;
    expect(last.stale).toBe(true);
    expect(last.pendingUnknown).toBeUndefined();
    expect(last.stateBytes).toBe(base64Encode(CURRENT));
  });

  it('does not flag the record after another refusal', async () => {
    const thrown = refusal('InvalidProof');
    const err = await mint(thrown).catch((e: unknown) => e);
    expect(err).toBe(thrown);
    expect(saved.at(-1)!.stale).toBeUndefined();
    expect(saved.at(-1)!.pendingUnknown).toBeUndefined();
  });

  it('does not flag a record left pendingUnknown', async () => {
    fake.discardFails = true;
    const thrown = refusal('NullifierAlreadyUsed');
    const err = await mint(thrown).catch((e: unknown) => e);
    expect(err).toBe(thrown);
    expect(saved.at(-1)!.pendingUnknown).toBe(true);
    expect(saved.some((r) => r.stale)).toBe(false);
  });

  it('does not flag the record after a wallet cancellation', async () => {
    const cancel = new TransactionError({
      stage: 'notSent',
      error: 'Cancelled',
      userRejected: true,
    });
    const err = await mint(cancel).catch((e: unknown) => e);
    expect(err).toBe(cancel);
    expect(saved.some((r) => r.stale)).toBe(false);
  });
});
