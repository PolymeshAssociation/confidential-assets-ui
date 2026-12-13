/**
 * `SettlementProvider`'s actions that spend the account's state, through the real leg service
 * (`runLegStateProof`) and the device's storage, with a fake transaction: the pending-state rule
 * as the user meets it. Success commits the pending state from the `AccountStateUpdated` event;
 * a refusal discards it; an unknown outcome keeps it flagged and checks it against the chain;
 * `NullifierAlreadyUsed` flags it stale and checks it once finalized. A cancelled password prompt
 * changes nothing and shows no failure.
 */

import type { SettlementContextValue } from '@/context/settlement/types';
import { LegProofRefusedError } from '@/services/confidential/settlement';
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
import { PasswordEntryCancelledError } from '@/utils/error';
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

const ACCOUNT = '0x' + 'aa'.repeat(32);
const DID = '0x' + '42'.repeat(32);
const SETTLEMENT = '0x' + '77'.repeat(32);
const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

// The chain reads of the state check and of the leaf path are not what these tests are about.
vi.mock('@/services/confidential/stateHealth', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/confidential/stateHealth')
  >()),
  assertStateCurrent: async () => {},
}));
vi.mock('@/utils/curveTreeQueries', () => ({
  readAccountLeafPathInputs: async () => ({}),
}));
// The worker's state after a proof: a fake holding a pending update (a real one needs a chain).
vi.mock('@/services/confidential/stateAfterProof', async () => {
  const { fakePendingState: pending } = await import('@/test/fakeTx');
  return {
    stateAfterProof: (sent: { free(): void }) => {
      sent.free();
      return pending();
    },
  };
});
// The block that spent the state is finalized at once.
vi.mock('@/services/confidential/finalizedBlock', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/confidential/finalizedBlock')
  >()),
  afterBestBlockFinalized: async (_api: unknown, check: () => unknown) =>
    check(),
}));

const toasts = vi.hoisted(() => [] as string[]);
vi.mock('@/context/operationToast', () => ({
  startOperationToast: ({ title }: { title: string }) => ({
    progress() {},
    succeed: (n: { title: string }) => toasts.push(`succeed: ${n.title}`),
    fail: (n: { title: string }) => toasts.push(`fail: ${n.title}`),
    cancel: () => toasts.push(`cancel: ${title}`),
  }),
}));

/** The fake api of `fakeEvents`, with the leg query and a `tx` factory. */
const api = vi.hoisted(() => ({ current: null as unknown }));
const dart = {
  accountLeafPath: async () => ({ pathBytes: new Uint8Array([1]) }),
  legStateProof: async () => ({
    proofHex: '0x' + 'ab'.repeat(10),
    transition: { kind: 'SenderAffirmation', rootBlock: 5 },
    publicValues: {
      nullifier: '0x' + '11'.repeat(32),
      updatedCommitment: C_PENDING,
    },
    stateBytes: new Uint8Array([0]),
  }),
};
const chain = vi.hoisted(() => ({
  submit: null as unknown as (p: unknown) => Promise<TransactionResult>,
  prompt: 'answer' as 'answer' | 'cancel',
  checked: [] as string[][],
  refreshed: 0,
}));

vi.mock('@/services/confidential/dartWorkerClient', () => ({
  dartWorker: {
    api: () => ({}),
    unlockedAccount: () => null,
    subscribe: () => () => {},
  },
}));
vi.mock('@/hooks/usePolymesh', () => ({
  usePolymesh: () => ({
    polkadotApi: api.current,
    genesisHash: '0x' + '01'.repeat(32),
    selectedAccount: {
      address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    },
  }),
}));
vi.mock('@/hooks/useConfidentialKey', () => {
  const value = {
    keys: [],
    selectedKey: { publicKey: '0x' + 'aa'.repeat(32) },
    executeWithKey: ({
      operation,
    }: {
      operation: (d: unknown) => Promise<unknown>;
    }) =>
      chain.prompt === 'cancel'
        ? Promise.reject(new PasswordEntryCancelledError())
        : operation(dartRef.current),
    executeWithStoredKey: () => {
      throw new Error('executeWithStoredKey called');
    },
  };
  return { useConfidentialKey: () => value };
});
const dartRef = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/hooks/useTransaction', () => {
  const submit = (p: unknown) => chain.submit(p);
  const value = { submitTransaction: submit, bindSigner: () => submit };
  return { useTransaction: () => value };
});
vi.mock('@/hooks/useChainRecords', () => ({
  useChainRecordStore: () => ({ remember: () => {} }),
}));
vi.mock('@/hooks/useAsset', () => {
  const value = {
    refreshRegisteredAssets: async () => {
      chain.refreshed++;
    },
    getAssetDetails: async () => null,
    checkStateHealth: async (ids: string[]) => {
      chain.checked.push(ids);
    },
  };
  return { useAsset: () => value };
});
vi.mock('@/hooks/useKeyHolderBounds', () => ({
  useKeyHolderBounds: () => ({ getBounds: async () => ({}) }),
}));

const { SettlementProvider } = await import('../SettlementProvider');
const { SettlementContext } = await import('../SettlementContext');

function makeApi(): ApiPromise {
  const base = fakeApi() as unknown as Record<string, unknown>;
  return {
    ...base,
    query: {
      confidentialAssets: {
        settlementLegs: async () => ({
          isNone: false,
          unwrap: () => ({ toU8a: () => new Uint8Array([9, 9]) }),
        }),
      },
    },
    tx: {
      confidentialAssets: new Proxy(
        {},
        {
          get: (_t, name: string) => (proof: string) => ({
            method: name,
            proof,
          }),
        },
      ),
    },
  } as unknown as ApiPromise;
}

describe('SettlementProvider: the account state after a leg action', () => {
  let keys: AccountKeys;
  let stateBytes: string;
  let ctx: SettlementContextValue | null | undefined = null;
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

  const saved = (): AccountAssetStateRecord =>
    getAccountAssetState(ACCOUNT, '7')!;
  const affirm = async () => {
    let outcome: unknown = 'ok';
    await act(async () => {
      await ctx!
        .affirmAsSender({ settlementId: SETTLEMENT, legId: 0, assetId: '7' })
        .catch((e: unknown) => {
          outcome = e;
        });
    });
    return outcome;
  };

  beforeEach(async () => {
    stubLocalStorage();
    bindStateChain('0x' + '01'.repeat(32));
    api.current = makeApi();
    dartRef.current = dart;
    toasts.length = 0;
    chain.checked = [];
    chain.refreshed = 0;
    chain.prompt = 'answer';
    saveAccountAssetState({
      version: 1,
      accountPublicKey: ACCOUNT,
      assetId: '7',
      stateBytes,
      leafIndex: '4',
      updatedAt: 1,
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    ctx = null;
    function Probe() {
      ctx = useContext(SettlementContext);
      return null;
    }
    root = await createHostlessRoot();
    await root.render(h(SettlementProvider, null, h(Probe)));
  });
  afterEach(async () => {
    await root.unmount();
    bindStateChain(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('success commits the pending state at the event’s leaf', async () => {
    chain.submit = async () =>
      txResult([accountStateUpdated(9n, C_PENDING), extrinsicSuccess()], ALICE);
    expect(await affirm()).toBe('ok');
    expect(saved().stateBytes).toBe(base64Encode(COMMITTED));
    expect(saved().leafIndex).toBe('9');
    expect(saved().pendingUnknown).toBeUndefined();
    expect(chain.refreshed).toBe(1);
    expect(toasts).toEqual(['succeed: Sender affirmation complete']);
  });

  it('a refusal discards the pending state: the balance is spendable as before', async () => {
    chain.submit = async () => {
      throw new TransactionError(
        { stage: 'included', events: [extrinsicFailed('InvalidProof')] },
        'Refused (confidentialAssets.InvalidProof)',
      );
    };
    const err = await affirm();
    expect(err).toBeInstanceOf(LegProofRefusedError);
    expect(saved().stateBytes).toBe(base64Encode(CURRENT));
    expect(saved().pendingUnknown).toBeUndefined();
    expect(saved().stale).toBeUndefined();
    expect(chain.checked).toEqual([]);
    expect(toasts).toEqual(['fail: Affirmation failed']);
  });

  it('an unknown outcome keeps the pending state flagged and checks it against the chain', async () => {
    chain.submit = async () => {
      throw new TransactionError({ stage: 'lost', error: 'connection lost' });
    };
    const err = await affirm();
    expect(err).toBeInstanceOf(TransactionOutcomeUnknownError);
    expect(saved().pendingUnknown).toBe(true);
    expect(saved().stateBytes).toBe(base64Encode(WITH_PENDING));
    expect(chain.checked).toEqual([['7']]);
    expect(toasts).toEqual(['fail: Outcome unknown']);
  });

  it('NullifierAlreadyUsed flags the state stale and checks it once finalized', async () => {
    chain.submit = async () => {
      throw new TransactionError(
        {
          stage: 'included',
          events: [extrinsicFailed('NullifierAlreadyUsed')],
        },
        'Refused (confidentialAssets.NullifierAlreadyUsed)',
      );
    };
    await affirm();
    expect(saved().stale).toBe(true);
    expect(saved().pendingUnknown).toBeUndefined();
    expect(chain.checked).toEqual([['7']]);
  });

  it('a state whose last outcome is unknown is not spent again', async () => {
    saveAccountAssetState({ ...saved(), pendingUnknown: true });
    let sent = false;
    chain.submit = async () => {
      sent = true;
      return txResult([], ALICE);
    };
    expect(await affirm()).toBeInstanceOf(Error);
    expect(sent).toBe(false);
    expect(saved().pendingUnknown).toBe(true);
  });

  it('a cancelled password prompt changes nothing and shows no failure', async () => {
    chain.prompt = 'cancel';
    const before = saved();
    expect(await affirm()).toBeInstanceOf(PasswordEntryCancelledError);
    expect(saved()).toEqual(before);
    expect(toasts).toEqual(['cancel: Affirming as sender']);
    expect(chain.checked).toEqual([]);
  });

  it('without a saved state for the asset, nothing is built or sent', async () => {
    let sent = false;
    chain.submit = async () => {
      sent = true;
      return txResult([], ALICE);
    };
    const err = await act(async () =>
      ctx!
        .claimAssets({ settlementId: SETTLEMENT, legId: 0, assetId: '8' })
        .catch((e: unknown) => e),
    );
    expect((err as Error).message).toMatch(/register for this asset first/);
    expect(sent).toBe(false);
  });
});
