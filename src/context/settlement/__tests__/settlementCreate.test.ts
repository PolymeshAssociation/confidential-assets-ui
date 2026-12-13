/**
 * `SettlementProvider.createSettlement` and `settleInstantly` through the context value, with the
 * leg inputs and the services faked:
 * - every library object built for the legs is freed, whatever the outcome;
 * - an unknown outcome keeps the settlement's reference in the transfer list, flagged, so it is
 *   not created twice; finding it on chain clears the flag;
 * - an instant settlement with an unknown outcome flags each local key's record and checks each
 *   party's saved state (the selected key's through the asset context, another's directly);
 * - a cancelled password prompt records nothing and shows no failure.
 */

import type { SettlementContextValue } from '@/context/settlement/types';
import { SettlementOutcomeUnknownError } from '@/services/confidential/settlement';
import { StateStaleError } from '@/services/confidential/stateErrors';
import { getSettlement } from '@/services/storage/settlementStorage';
import { TransactionOutcomeUnknownError } from '@/services/transaction/outcome';
import { createHostlessRoot } from '@/test/hostlessRoot';
import { stubLocalStorage } from '@/test/memoryStorage';
import { PasswordEntryCancelledError } from '@/utils/error';
import { act, createElement as h, useContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const A = {
  publicKey: '0x' + 'aa'.repeat(32),
  encryptionPublicKey: '0x' + 'a1'.repeat(32),
  alias: 'A',
};
const B = {
  publicKey: '0x' + 'bb'.repeat(32),
  encryptionPublicKey: '0x' + 'b1'.repeat(32),
  alias: 'B',
};
const GENESIS = '0x' + '01'.repeat(32);
const REF = '0x' + '77'.repeat(32);
const WALLET = { address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY' };

/** What happened outside the provider, in order. */
const effects = vi.hoisted(() => [] as string[]);
/** How the service ends: a result, or this error. */
const service = vi.hoisted(() => ({ fail: null as unknown }));
const toasts = vi.hoisted(() => [] as string[]);

vi.mock('@/services/confidential/settlement/legInputs', () => ({
  // Each leg owns one library object, freed by the provider.
  buildLegInput: async (
    leg: { assetId: string },
    _get: unknown,
    owned: { free(): void }[],
  ) => {
    owned.push({ free: () => effects.push(`free ${leg.assetId}`) });
    return {
      assetDetails: { mediators: [], auditors: [] },
      assetState: {},
      senderPublicKeys: {},
      receiverPublicKeys: {},
    };
  },
}));
vi.mock('@/services/confidential/settlement', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/confidential/settlement')
  >()),
  createSettlement: async () => {
    effects.push('create');
    if (service.fail) throw service.fail;
    return {
      settlementId: '0x' + '77'.repeat(32),
      txHash: '0xaa',
      blockNumber: 1,
      legCount: 1,
      chainRecord: {},
    };
  },
  executeInstantSettlement: async () => {
    effects.push('settle');
    if (service.fail) throw service.fail;
    return {
      settlementId: '0x' + '77'.repeat(32),
      txHash: '0xaa',
      blockNumber: 1,
      legCount: 1,
      chainRecord: {},
      proofBytes: 1,
      proofCount: 2,
      submitter: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
      parties: [],
    };
  },
}));
vi.mock('@/services/confidential/chainReads', () => ({
  readSettlementStatus: async () => 'Pending',
}));
vi.mock('@/services/confidential/stateHealth', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/confidential/stateHealth')
  >()),
  resolveAccountStates: async (p: {
    accountPublicKey: string;
    assetIds: string[];
  }) => {
    effects.push(`check ${p.accountPublicKey} ${p.assetIds.join(',')}`);
    return [];
  },
}));
vi.mock('@/context/operationToast', () => ({
  startOperationToast: ({ title }: { title: string }) => ({
    progress() {},
    succeed: (n: { title: string }) => toasts.push(`succeed: ${n.title}`),
    fail: (n: { title: string }) => toasts.push(`fail: ${n.title}`),
    cancel: () => toasts.push(`cancel: ${title}`),
  }),
}));
vi.mock('@/services/confidential/dartWorkerClient', () => ({
  dartWorker: {
    api: () => ({}),
    unlockedAccount: () => null,
    subscribe: () => () => {},
  },
}));

const stable = vi.hoisted(() => {
  const count = { toNumber: () => 0 };
  return {
    polymesh: {
      polkadotApi: {
        query: {
          confidentialAssets: {
            settlementPendingAffirmations: async () => count,
            settlementPendingFinalizations: async () => count,
          },
        },
      },
      genesisHash: '0x' + '01'.repeat(32),
      selectedAccount: {
        address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
      },
    },
    key: null as unknown,
    asset: {
      refreshRegisteredAssets: async () => {},
      getAssetDetails: async () => null,
      checkStateHealth: async (ids: string[]) => {
        effects.push(`check selected ${ids.join(',')}`);
      },
    },
  };
});
vi.mock('@/hooks/usePolymesh', () => ({ usePolymesh: () => stable.polymesh }));
vi.mock('@/hooks/useConfidentialKey', () => ({
  useConfidentialKey: () => stable.key,
}));
vi.mock('@/hooks/useTransaction', () => {
  const submit = async () => ({});
  const value = { submitTransaction: submit, bindSigner: () => submit };
  return { useTransaction: () => value };
});
vi.mock('@/hooks/useChainRecords', () => ({
  useChainRecordStore: () => ({ remember: () => {} }),
}));
vi.mock('@/hooks/useAsset', () => ({ useAsset: () => stable.asset }));
vi.mock('@/hooks/useKeyHolderBounds', () => ({
  useKeyHolderBounds: () => ({ getBounds: async () => ({}) }),
}));

const { SettlementProvider } = await import('../SettlementProvider');
const { SettlementContext } = await import('../SettlementContext');

/** One leg: A sends asset `assetId` to B. */
const leg = (assetId: string) => ({
  assetId,
  amount: 5n,
  sender: {
    accountPublicKey: A.publicKey,
    encryptionPublicKey: A.encryptionPublicKey,
  },
  receiver: {
    accountPublicKey: B.publicKey,
    encryptionPublicKey: B.encryptionPublicKey,
  },
});

describe('SettlementProvider: create and settle instantly', () => {
  let ctx: SettlementContextValue | null | undefined;
  let root: Awaited<ReturnType<typeof createHostlessRoot>>;

  function Probe() {
    ctx = useContext(SettlementContext);
    return null;
  }
  const render = () => root.render(h(SettlementProvider, null, h(Probe)));
  const outcome = (p: () => Promise<unknown>) =>
    act(async () =>
      p().then(
        () => 'ok',
        (e: unknown) => e,
      ),
    );
  const unknown = () =>
    new SettlementOutcomeUnknownError(
      REF,
      new TransactionOutcomeUnknownError(),
    );
  const listed = () => [...ctx!.settlements.values()];

  beforeEach(async () => {
    stubLocalStorage();
    effects.length = 0;
    toasts.length = 0;
    service.fail = null;
    stable.key = {
      keys: [A, B],
      selectedKey: A,
      executeWithKey: () => {
        throw new Error('executeWithKey called');
      },
      executeWithStoredKey: () => {
        throw new Error('executeWithStoredKey called');
      },
    };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    stable.polymesh = { ...stable.polymesh, selectedAccount: WALLET };
    root = await createHostlessRoot();
    await render();
  });
  afterEach(async () => {
    await root.unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('createSettlement', () => {
    const create = () =>
      outcome(() => ctx!.createSettlement({ legs: [leg('7'), leg('8')] }));

    it('records the transfer with the creator’s roles and frees every leg’s objects', async () => {
      expect(await create()).toBe('ok');
      expect(effects).toEqual(['create', 'free 7', 'free 8']);
      expect(listed()).toMatchObject([
        { settlementId: REF, roles: ['sender'] },
      ]);
      expect(listed()[0]!.outcomeUnknown).toBeUndefined();
    });

    it('frees every leg’s objects when the service fails', async () => {
      service.fail = new Error('proof failed');
      expect(await create()).toBe(service.fail);
      expect(effects).toEqual(['create', 'free 7', 'free 8']);
      expect(listed()).toEqual([]);
      expect(toasts).toEqual(['fail: Create failed']);
    });

    it('an unknown outcome keeps the reference, flagged, until it is found on chain', async () => {
      service.fail = unknown();
      expect(await create()).toBe(service.fail);
      expect(effects).toEqual(['create', 'free 7', 'free 8']);
      expect(listed()).toMatchObject([
        { settlementId: REF, roles: ['sender'], outcomeUnknown: true },
      ]);
      expect(toasts).toEqual(['fail: Outcome unknown']);

      await outcome(() => ctx!.querySettlementStatus(REF));
      expect(getSettlement(REF, A.publicKey, GENESIS)?.outcomeUnknown).toBe(
        undefined,
      );
      expect(listed()[0]!.outcomeUnknown).toBeUndefined();
    });

    it('a cancelled password prompt records nothing and shows no failure', async () => {
      service.fail = new PasswordEntryCancelledError();
      expect(await create()).toBe(service.fail);
      expect(listed()).toEqual([]);
      expect(toasts).toEqual(['cancel: Creating transfer']);
    });
  });

  describe('settleInstantly', () => {
    const settle = () =>
      outcome(() => ctx!.settleInstantly({ legs: [leg('7')] }));

    it('records the transfer for each local key with a role', async () => {
      expect(await settle()).toBe('ok');
      expect(getSettlement(REF, A.publicKey, GENESIS)?.roles).toEqual([
        'sender',
      ]);
      expect(getSettlement(REF, B.publicKey, GENESIS)?.roles).toEqual([
        'receiver',
      ]);
      expect(effects).toEqual(['settle', 'free 7']);
    });

    it('an unknown outcome flags each key’s record and checks every party’s state', async () => {
      service.fail = unknown();
      expect(await settle()).toBe(service.fail);
      expect(getSettlement(REF, A.publicKey, GENESIS)?.outcomeUnknown).toBe(
        true,
      );
      expect(getSettlement(REF, B.publicKey, GENESIS)?.outcomeUnknown).toBe(
        true,
      );
      // The selected key's state through the asset context; the other's directly.
      expect(effects).toEqual(
        expect.arrayContaining([
          'check selected 7',
          `check ${B.publicKey} 7`,
          'free 7',
        ]),
      );
    });

    it('a stale state checks every party, and records nothing', async () => {
      service.fail = new StateStaleError();
      await settle();
      expect(effects).toEqual(
        expect.arrayContaining(['check selected 7', `check ${B.publicKey} 7`]),
      );
      expect(getSettlement(REF, A.publicKey, GENESIS)).toBeNull();
    });

    it('a cancelled password prompt records nothing and checks nothing', async () => {
      service.fail = new PasswordEntryCancelledError();
      await settle();
      expect(effects).toEqual(['settle', 'free 7']);
      expect(getSettlement(REF, A.publicKey, GENESIS)).toBeNull();
      expect(toasts).toEqual(['cancel: Settling instantly']);
    });

    it('refuses without a wallet account, before anything is built', async () => {
      stable.polymesh = { ...stable.polymesh, selectedAccount: null as never };
      await render();
      const err = await settle();
      expect((err as Error).message).toMatch(/select a signing account/);
      expect(effects).toEqual([]);
    });
  });
});
