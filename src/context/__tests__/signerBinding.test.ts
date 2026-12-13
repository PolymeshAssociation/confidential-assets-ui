/**
 * Signer binding through the real `TransactionProvider`: a flow started for one wallet account
 * never signs as another. `bindSigner()` binds the account selected when the flow starts; when
 * the wallet's account changes before the flow submits, the submit refuses with
 * `SignerChangedError` and the wallet is never asked. The settlement provider binds at the start
 * of its signed actions, and a draft's submit refuses an account other than the draft's
 * submitter, or another network's draft, before anything is built.
 */

import type { SettlementContextValue } from '@/context/settlement/types';
import { SignerChangedError } from '@/context/transaction';
import type { TransactionContextValue } from '@/context/transaction/types';
import type { SettlementDraftRecord } from '@/services/storage/draftStorage';
import { createHostlessRoot } from '@/test/hostlessRoot';
import { stubLocalStorage } from '@/test/memoryStorage';
import { act, createElement as h, useContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const GENESIS = '0x' + '01'.repeat(32);

const wallet = vi.hoisted(() => ({
  selected: null as string | null,
  /** The accounts the wallet was asked to sign as. */
  signedAs: [] as string[],
}));
vi.mock('@/hooks/usePolymesh', () => ({
  usePolymesh: () => ({
    polkadotApi: {},
    genesisHash: '0x' + '01'.repeat(32),
    selectedAccount: wallet.selected ? { address: wallet.selected } : null,
    signingManager: { getExternalSigner: () => ({}) },
  }),
}));
vi.mock('@/services/transaction/submit', () => ({
  signAndWatch: async (p: { account: string }) => {
    wallet.signedAs.push(p.account);
    return {
      txHash: '0xaa',
      blockHash: '0xbb',
      blockNumber: 10,
      txIndex: 1,
      events: [],
      signer: p.account,
    };
  },
}));
vi.mock('@/hooks/useModal', () => ({
  useModal: () => ({
    openWalletModal: () => {},
    openKeySelectionModal: () => {},
  }),
}));
vi.mock('@/components', () => ({ TransactionNotification: () => null }));
vi.mock('@mantine/notifications', () => ({
  notifications: { show: () => 'n', update: () => {}, hide: () => {} },
}));
vi.mock('@/context/operationToast', () => ({
  startOperationToast: () => ({
    progress() {},
    succeed() {},
    fail() {},
    cancel() {},
  }),
}));

/** The leg service: waits for `proofBuilt`, then submits (the proof takes a while). */
const leg = vi.hoisted(() => ({
  proofBuilt: Promise.resolve(),
  bundleCalls: 0,
}));
vi.mock('@/services/confidential/settlement', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/confidential/settlement')
  >()),
  affirmSettlementSender: async (p: {
    submitTransaction: (q: { tx: unknown; tag: string }) => Promise<unknown>;
  }) => {
    await leg.proofBuilt;
    const result = await p.submitTransaction({ tx: {}, tag: 'affirm' });
    return { ...(result as object), chainRecord: {} };
  },
  submitInstantSettlementBundle: async () => {
    leg.bundleCalls++;
    throw new Error('not reached in these tests');
  },
}));
vi.mock('@/services/confidential/dartWorkerClient', () => ({
  dartWorker: { api: () => ({}), unlockedAccount: () => null },
}));
vi.mock('@/hooks/useConfidentialKey', () => {
  const value = {
    keys: [],
    selectedKey: { publicKey: '0x' + 'aa'.repeat(32) },
    executeWithKey: ({ operation }: { operation: (d: unknown) => unknown }) =>
      operation({}),
    executeWithStoredKey: () => {
      throw new Error('executeWithStoredKey called');
    },
  };
  return { useConfidentialKey: () => value };
});
vi.mock('@/services/storage/assetStorage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/storage/assetStorage')>()),
  // A saved state to spend (its bytes are never read: the service is a fake).
  getAccountAssetState: () => ({ assetId: '7', stateBytes: '' }),
}));
vi.mock('@/hooks/useChainRecords', () => ({
  useChainRecordStore: () => ({ remember: () => {} }),
}));
vi.mock('@/hooks/useAsset', () => {
  const value = {
    refreshRegisteredAssets: async () => {},
    getAssetDetails: async () => null,
    checkStateHealth: async () => {},
  };
  return { useAsset: () => value };
});
vi.mock('@/hooks/useKeyHolderBounds', () => ({
  useKeyHolderBounds: () => ({ getBounds: async () => ({}) }),
}));

const { TransactionProvider } = await import(
  '../transaction/TransactionProvider'
);
const { TransactionContext } = await import(
  '../transaction/TransactionContext'
);
const { SettlementProvider } = await import('../settlement/SettlementProvider');
const { SettlementContext } = await import('../settlement/SettlementContext');

describe('signer binding', () => {
  let tx: TransactionContextValue | null | undefined;
  let settlement: SettlementContextValue | null | undefined;
  let root: Awaited<ReturnType<typeof createHostlessRoot>>;

  function Probe() {
    tx = useContext(TransactionContext);
    settlement = useContext(SettlementContext);
    return null;
  }
  const render = () =>
    root.render(
      h(TransactionProvider, null, h(SettlementProvider, null, h(Probe))),
    );
  /** The wallet's selected account changes. */
  const switchTo = async (account: string) => {
    wallet.selected = account;
    await render();
  };
  const outcome = (p: Promise<unknown>) =>
    act(async () =>
      p.then(
        () => 'ok',
        (e: unknown) => e,
      ),
    );

  beforeEach(async () => {
    stubLocalStorage();
    wallet.selected = ALICE;
    wallet.signedAs = [];
    leg.proofBuilt = Promise.resolve();
    leg.bundleCalls = 0;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    root = await createHostlessRoot();
    await render();
  });
  afterEach(async () => {
    await root.unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('TransactionProvider.bindSigner', () => {
    it('signs as the bound account while it is still selected', async () => {
      const submit = tx!.bindSigner();
      expect(await outcome(submit({ tx: {} as never, tag: 't' }))).toBe('ok');
      expect(wallet.signedAs).toEqual([ALICE]);
    });

    it('refuses once the wallet selects another account; the wallet is never asked', async () => {
      const submit = tx!.bindSigner();
      await switchTo(BOB);
      const err = await outcome(submit({ tx: {} as never, tag: 't' }));
      expect(err).toBeInstanceOf(SignerChangedError);
      expect(err).toMatchObject({ expected: ALICE, actual: BOB });
      expect(wallet.signedAs).toEqual([]);
    });

    it('an unbound submit signs as the account selected when it is called', async () => {
      await switchTo(BOB);
      await outcome(tx!.submitTransaction({ tx: {} as never, tag: 't' }));
      expect(wallet.signedAs).toEqual([BOB]);
    });
  });

  describe('SettlementProvider', () => {
    it('a leg action started for one account refuses to sign as another', async () => {
      let built!: () => void;
      leg.proofBuilt = new Promise<void>((r) => (built = r));
      const run = settlement!.affirmAsSender({
        settlementId: '0x' + '77'.repeat(32),
        legId: 0,
        assetId: '7',
      });
      // The wallet's account changes while the proof is built.
      await switchTo(BOB);
      built();
      expect(await outcome(run)).toBeInstanceOf(SignerChangedError);
      expect(wallet.signedAs).toEqual([]);
    });

    it('a leg action signs as its account when nothing changed', async () => {
      const run = settlement!.affirmAsSender({
        settlementId: '0x' + '77'.repeat(32),
        legId: 0,
        assetId: '7',
      });
      expect(await outcome(run)).toBe('ok');
      expect(wallet.signedAs).toEqual([ALICE]);
    });

    describe('a draft’s submit, before anything is built', () => {
      const record = (
        over: Partial<SettlementDraftRecord['draft']> = {},
      ): SettlementDraftRecord =>
        ({
          version: 1,
          draft: {
            genesisHash: GENESIS,
            submitter: ALICE,
            settlementRef: '0x' + '77'.repeat(32),
            settlementProof: '0x00',
            ...over,
          },
          received: [],
          answers: [],
          savedAt: 1,
        }) as unknown as SettlementDraftRecord;

      it('refuses an account other than the draft’s submitter', async () => {
        await switchTo(BOB);
        const err = await outcome(
          settlement!.submitDraft({ record: record() }),
        );
        expect(err).toBeInstanceOf(SignerChangedError);
        expect(leg.bundleCalls).toBe(0);
      });

      it('refuses another network’s draft', async () => {
        const err = await outcome(
          settlement!.submitDraft({
            record: record({ genesisHash: '0x' + '02'.repeat(32) }),
          }),
        );
        expect((err as Error).message).toBe(
          'This file is for another network.',
        );
        expect(leg.bundleCalls).toBe(0);
      });

      it('refuses without a wallet account', async () => {
        wallet.selected = null;
        await render();
        const err = await outcome(
          settlement!.submitDraft({ record: record() }),
        );
        expect((err as Error).message).toMatch(/select a signing account/);
        expect(leg.bundleCalls).toBe(0);
      });

      it('goes on to the bundle for the submitter', async () => {
        await outcome(settlement!.submitDraft({ record: record() }));
        expect(leg.bundleCalls).toBe(1);
      });
    });
  });
});
