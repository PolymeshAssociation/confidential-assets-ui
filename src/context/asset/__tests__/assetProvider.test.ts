/**
 * `AssetProvider` through its context value, with the real mint service and the device's
 * storage, and a fake chain:
 * - a mint commits, discards or flags its pending state by the outcome (the pending-state rule);
 * - a state check is bound to the key it ran for: a report that ends after another key was
 *   selected never shows under it, and what is kept of a report holds no state record;
 * - a registration never overwrites a usable saved state, and a state an action holds is never
 *   removed;
 * - an asset administration call signs only as the account it was opened for.
 */

import type { AssetContextValue } from '@/context/asset/types';
import { StateAlreadySavedError } from '@/services/confidential/registerAsset';
import type { StateHealthReport } from '@/services/confidential/stateHealth';
import {
  StateInUseError,
  withStateLock,
} from '@/services/confidential/stateLock';
import {
  bindStateChain,
  getAccountAssetState,
  saveAccountAssetState,
} from '@/services/storage/assetStorage';
import {
  TransactionError,
  TransactionOutcomeUnknownError,
} from '@/services/transaction/outcome';
import type { TransactionResult } from '@/services/transaction/types';
import {
  accountStateUpdated,
  extrinsicFailed,
  extrinsicSuccess,
  fakeApi,
} from '@/test/fakeEvents';
import {
  C_PENDING,
  COMMITTED,
  CURRENT,
  txResult,
  WITH_PENDING,
} from '@/test/fakeTx';
import { createHostlessRoot } from '@/test/hostlessRoot';
import { newKeys } from '@/test/keys';
import { stubLocalStorage } from '@/test/memoryStorage';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import { base64Encode } from '@polkadot/util-crypto';
import type { AccountKeys } from '@polymesh/dart-wasm';
import { act, createElement as h, useContext } from 'react';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { AssetAdminOutcomeUnknownError } from '../assetAdminRefusal';

const A = { publicKey: '0x' + 'aa'.repeat(32) };
const B = { publicKey: '0x' + 'bb'.repeat(32) };
const DID = '0x' + '42'.repeat(32);
const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

/** What the chain check reports, per call; each waits for the test when `hold` is set. */
const health = vi.hoisted(() => ({
  calls: [] as { account: string; assetIds: string[] }[],
  hold: false,
  release: [] as (() => void)[],
  reports: (): StateHealthReport[] => [],
}));
vi.mock('@/services/confidential/stateHealth', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/confidential/stateHealth')
  >()),
  assertStateCurrent: async () => {},
  resolveAccountStates: async (p: {
    accountPublicKey: string;
    assetIds: string[];
  }) => {
    health.calls.push({ account: p.accountPublicKey, assetIds: p.assetIds });
    if (health.hold) await new Promise<void>((r) => health.release.push(r));
    return health.reports();
  },
}));
vi.mock('@/utils/curveTreeQueries', () => ({
  readAccountLeafPathInputs: async () => ({}),
}));
vi.mock('@/services/confidential/stateAfterProof', async () => {
  const { fakePendingState } = await import('@/test/fakeTx');
  return {
    stateAfterProof: (sent: { free(): void }) => {
      sent.free();
      return fakePendingState();
    },
  };
});

const chain = vi.hoisted(() => ({
  api: null as unknown,
  submit: null as unknown as (p: {
    expectedSigner?: string;
  }) => Promise<TransactionResult>,
  /** What each submit was bound to. */
  boundTo: [] as (string | undefined)[],
  keyed: 0,
}));
const key = vi.hoisted(() => ({
  selected: null as { publicKey: string } | null,
}));
const notices = vi.hoisted(() => [] as string[]);

// The same values on every render, as the provider gives.
const polymesh = vi.hoisted(() => ({
  value: {
    polkadotApi: null as unknown,
    selectedAccount: {
      address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    },
    accountIdentity: null,
    sdk: { getSigningIdentity: async () => ({ did: '0x' + '42'.repeat(32) }) },
    genesisHash: '0x' + '01'.repeat(32),
  },
}));
vi.mock('@/hooks/usePolymesh', () => ({ usePolymesh: () => polymesh.value }));
vi.mock('@/hooks/useConfidentialKey', () => ({
  useConfidentialKey: () => ({
    selectedKey: key.selected,
    executeWithKey: ({ operation }: { operation: (d: unknown) => unknown }) => {
      chain.keyed++;
      return operation(dart);
    },
  }),
}));
vi.mock('@/hooks/useTransaction', () => {
  const submitTransaction = (p: { expectedSigner?: string }) => {
    chain.boundTo.push(p.expectedSigner);
    return chain.submit(p);
  };
  const value = {
    submitTransaction,
    // Bound to the wallet's account at the start, as `TransactionProvider` does.
    bindSigner: () => (p: { expectedSigner?: string }) =>
      submitTransaction({
        ...p,
        expectedSigner:
          p.expectedSigner ??
          '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
      }),
  };
  return { useTransaction: () => value };
});
vi.mock('@/hooks/useChainRecords', () => ({
  useChainRecordStore: () => ({ remember: () => {} }),
}));
vi.mock('@/hooks/useAssetFreezeStates', () => ({
  useAssetFreezeStates: () => new Map(),
}));
vi.mock('@/context/operationToast', () => ({
  startOperationToast: () => ({
    progress() {},
    succeed() {},
    fail() {},
    cancel() {},
  }),
}));
vi.mock('@mantine/notifications', () => ({
  notifications: {
    show: (n: { title: string }) => notices.push(n.title),
  },
}));
vi.mock('@/services/confidential/setAssetFrozen', () => ({
  setConfidentialAssetFrozen: async (p: {
    submitTransaction: (q: object) => Promise<unknown>;
  }) => {
    await p.submitTransaction({ tx: {}, tag: 'freeze' });
    return { chainRecord: {} };
  },
  queryAssetFreeze: async () => ({ frozenBy: 'Owner' }),
}));

const dart = {
  accountLeafPath: async () => ({ pathBytes: new Uint8Array([1]) }),
  assetMintingProof: async () => ({
    proofHex: '0x' + 'ab'.repeat(10),
    transition: { kind: 'Minting', rootBlock: 5 },
    publicValues: {
      nullifier: '0x' + '11'.repeat(32),
      updatedCommitment: C_PENDING,
    },
    stateBytes: new Uint8Array([0]),
  }),
};

/** No asset on chain (no rows), no registrations: only what a test saves locally. */
function makeApi(): ApiPromise {
  const none = async () => ({ isSome: false });
  return {
    ...(fakeApi() as unknown as Record<string, unknown>),
    query: {
      confidentialAssets: {
        details: none,
        names: none,
        symbols: none,
        decimals: none,
        keys: none,
        assetFrozen: none,
        accountAssetRegistrations: { entries: async () => [] },
        ownerAssets: { keys: async () => [] },
      },
    },
    tx: {
      confidentialAssets: {
        mintAsset: (proof: string) => ({ method: 'mintAsset', proof }),
      },
    },
  } as unknown as ApiPromise;
}

const { AssetProvider } = await import('../AssetProvider');
const { AssetContext } = await import('../AssetContext');

describe('AssetProvider', () => {
  let keys: AccountKeys;
  let stateBytes: string;
  let ctx: AssetContextValue | null | undefined;
  let root: Awaited<ReturnType<typeof createHostlessRoot>>;

  beforeAll(() => {
    keys = newKeys();
    const registration = keys.accountAssetRegistration(7, DID);
    const state = registration.accountAssetState();
    registration.free();
    state.setLeafIndex(4n);
    stateBytes = base64Encode(state.toBytes());
    state.free();
  });
  afterAll(() => keys.clear());

  function Probe() {
    ctx = useContext(AssetContext);
    return null;
  }
  const render = () => root.render(h(AssetProvider, null, h(Probe)));
  const saveState = (
    account: string,
    over: Partial<AccountAssetStateRecord> = {},
  ) =>
    saveAccountAssetState({
      version: 1,
      accountPublicKey: account,
      assetId: '7',
      stateBytes,
      leafIndex: '4',
      updatedAt: 1,
      ...over,
    });
  const saved = () => getAccountAssetState(A.publicKey, '7')!;
  const outcome = (p: () => Promise<unknown>) =>
    act(async () =>
      p().then(
        () => 'ok',
        (e: unknown) => e,
      ),
    );
  const report = (
    over: Partial<StateHealthReport> = {},
  ): StateHealthReport => ({
    assetId: '7',
    status: 'pending',
    resolution: 'none',
    sight: {} as StateHealthReport['sight'],
    waitingFor: 'eraEnd',
    discardAtBlock: 99,
    record: { stateBytes: 'secret' } as AccountAssetStateRecord,
    ...over,
  });

  beforeEach(async () => {
    stubLocalStorage();
    bindStateChain(polymesh.value.genesisHash);
    chain.api = makeApi();
    polymesh.value = { ...polymesh.value, polkadotApi: chain.api };
    chain.boundTo = [];
    chain.keyed = 0;
    health.calls = [];
    health.hold = false;
    health.release = [];
    health.reports = () => [];
    notices.length = 0;
    key.selected = A;
    ctx = null;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    saveState(A.publicKey);
    root = await createHostlessRoot();
    await render();
    health.calls = [];
  });
  afterEach(async () => {
    await root.unmount();
    bindStateChain(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('mint: the pending state by outcome', () => {
    const mint = () =>
      outcome(() => ctx!.mintAsset({ assetId: '7', amount: 10n }));

    it('success commits it at the event’s leaf', async () => {
      chain.submit = async () =>
        txResult(
          [accountStateUpdated(9n, C_PENDING), extrinsicSuccess()],
          ALICE,
        );
      expect(await mint()).toBe('ok');
      expect(saved().stateBytes).toBe(base64Encode(COMMITTED));
      expect(saved().leafIndex).toBe('9');
      expect(saved().pendingUnknown).toBeUndefined();
      expect(health.calls).toEqual([]);
    });

    it('a refusal discards it', async () => {
      chain.submit = async () => {
        throw new TransactionError(
          { stage: 'included', events: [extrinsicFailed('InvalidProof')] },
          'Refused (confidentialAssets.InvalidProof)',
        );
      };
      expect(await mint()).toBeInstanceOf(TransactionError);
      expect(saved().stateBytes).toBe(base64Encode(CURRENT));
      expect(saved().pendingUnknown).toBeUndefined();
      expect(health.calls).toEqual([]);
    });

    it('an unknown outcome keeps it flagged and checks it against the chain', async () => {
      chain.submit = async () => {
        throw new TransactionError({ stage: 'lost', error: 'connection lost' });
      };
      expect(await mint()).toBeInstanceOf(TransactionOutcomeUnknownError);
      expect(saved().pendingUnknown).toBe(true);
      expect(saved().stateBytes).toBe(base64Encode(WITH_PENDING));
      expect(health.calls).toEqual([{ account: A.publicKey, assetIds: ['7'] }]);
    });

    it('is bound to the wallet account selected when it started', async () => {
      chain.submit = async () =>
        txResult(
          [accountStateUpdated(9n, C_PENDING), extrinsicSuccess()],
          ALICE,
        );
      await mint();
      expect(chain.boundTo).toEqual([ALICE]);
    });
  });

  describe('state checks', () => {
    it('shows the selected key’s report, without its state record', async () => {
      health.reports = () => [report()];
      await act(async () => ctx!.checkStateHealth(['7']));
      const view = ctx!.stateHealth.get('7');
      expect(view).toMatchObject({ status: 'pending', waitingFor: 'eraEnd' });
      expect(view).not.toHaveProperty('record');
    });

    it('a check that ends after another key was selected never shows under it', async () => {
      health.hold = true;
      health.reports = () => [report()];
      let done!: Promise<void>;
      await act(async () => {
        done = ctx!.checkStateHealth(['7']);
      });
      expect(ctx!.checkingStateHealth.has('7')).toBe(true);
      key.selected = B;
      await render();
      expect(ctx!.checkingStateHealth.size).toBe(0);
      await act(async () => {
        health.release.forEach((r) => r());
        await done;
      });
      expect(ctx!.stateHealth.size).toBe(0);
      expect(ctx!.checkingStateHealth.size).toBe(0);
    });

    it('a resolved state reloads the rows and says what happened', async () => {
      health.reports = () => [
        report({ status: 'current', resolution: 'committed', leafIndex: '9' }),
      ];
      await act(async () => ctx!.checkStateHealth(['7']));
      expect(notices).toEqual(['State updated from the chain']);
    });

    it('a pending state is checked again after 30 s', async () => {
      vi.useFakeTimers();
      try {
        health.reports = () => [report()];
        await act(async () => ctx!.checkStateHealth(['7']));
        health.calls = [];
        await act(async () => {
          await vi.advanceTimersByTimeAsync(29_000);
        });
        expect(health.calls).toEqual([]);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1_000);
        });
        expect(health.calls).toEqual([
          { account: A.publicKey, assetIds: ['7'] },
        ]);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('saved states', () => {
    it('a registration never overwrites a usable saved state', async () => {
      chain.submit = async () => txResult([], ALICE);
      const err = await outcome(() => ctx!.registerAsset({ assetId: '7' }));
      expect(err).toBeInstanceOf(StateAlreadySavedError);
      expect(chain.keyed).toBe(0);
      expect(chain.boundTo).toEqual([]);
      expect(saved().stateBytes).toBe(stateBytes);
    });

    it('a state an action holds is not removed', async () => {
      let release!: () => void;
      const held = withStateLock(
        A.publicKey,
        '7',
        () => new Promise<void>((r) => (release = r)),
      );
      const err = await outcome(() => ctx!.removeAccountState('7'));
      expect(err).toBeInstanceOf(StateInUseError);
      expect(getAccountAssetState(A.publicKey, '7')).not.toBeNull();
      release();
      await held;
      expect(await outcome(() => ctx!.removeAccountState('7'))).toBe('ok');
      expect(getAccountAssetState(A.publicKey, '7')).toBeNull();
    });
  });

  describe('asset administration', () => {
    it('signs only as the account the action was opened for', async () => {
      chain.submit = async () => txResult([], ALICE);
      const signer = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
      await outcome(() =>
        ctx!.setAssetFrozen({ assetId: '7', frozen: true, signer }),
      );
      expect(chain.boundTo).toEqual([signer]);
    });

    it('a lost transaction is reported with what the chain holds now', async () => {
      chain.submit = async () => {
        throw new TransactionError({ stage: 'lost', error: 'connection lost' });
      };
      const err = await outcome(() =>
        ctx!.setAssetFrozen({ assetId: '7', frozen: true }),
      );
      expect(err).toBeInstanceOf(AssetAdminOutcomeUnknownError);
    });
  });
});
