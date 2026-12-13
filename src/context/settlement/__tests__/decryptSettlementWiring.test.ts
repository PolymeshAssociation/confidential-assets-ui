/**
 * `SettlementProvider.decryptSettlement` wired to the key actions over a fake worker: the
 * caller's `atOperationEnd` runs inside the keyed operation (its `finally`), on success and on
 * failure, so it sees the keys still held, before a one-operation unlock locks them again.
 */

import type { SettlementContextValue } from '@/context/settlement/types';
import type { DartApi } from '@/services/confidential/dartApi';
import { createHostlessRoot } from '@/test/hostlessRoot';
import { stubLocalStorage } from '@/test/memoryStorage';
import { act, createElement as h, useContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ACCOUNT = '0x' + 'aa'.repeat(32);

/** What happened, in order: the service's call, the caller's step, the worker's lock. */
const events = vi.hoisted(() => [] as string[]);

/** A worker holding one account's keys or none; each unlock is a new session. */
const worker = vi.hoisted(() => {
  let nextSession = 1;
  const w = {
    account: null as string | null,
    current: null as number | null,
    unlockedAccount: () => w.account,
    session: () => w.current,
    keyedCallInFlight: () => false,
    api: () => ({}) as DartApi,
    subscribe: () => () => {},
    lock: async () => {
      events.push('lock');
      w.account = null;
      w.current = null;
    },
    unlockAs(account: string) {
      w.account = account;
      w.current = nextSession++;
    },
  };
  return w;
});

const service = vi.hoisted(() => ({ fail: null as Error | null }));

vi.mock('@/services/confidential/dartWorkerClient', () => ({
  dartWorker: worker,
}));
vi.mock('@/services/confidential/settlement', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/confidential/settlement')
  >()),
  decryptSettlement: async ({ legId }: { legId: number }) => {
    events.push(`decrypt (keys held: ${worker.unlockedAccount() !== null})`);
    if (service.fail) throw service.fail;
    return { leg: { legId, roles: [] } };
  },
}));
vi.mock('@/context/operationToast', () => ({
  startOperationToast: () => ({
    progress() {},
    succeed() {},
    fail() {},
    cancel() {},
  }),
}));
vi.mock('@/hooks/usePolymesh', () => ({
  usePolymesh: () => ({
    polkadotApi: {},
    genesisHash: '0x' + '01'.repeat(32),
    selectedAccount: null,
  }),
}));
vi.mock('@/hooks/useConfidentialKey', async () => {
  const { createKeyActions: create } = await import(
    '@/context/confidential-key/keyActions'
  );
  // Without keep-unlocked: each operation unlocks (no prompt) and locks again when it ends.
  const actions = create({
    worker,
    keepUnlockedMs: 600_000,
    keepUnlocked: () => false,
    onWindowEnd: () => {},
  });
  const key = { publicKey: ACCOUNT };
  const value = {
    keys: [],
    selectedKey: key,
    executeWithKey: ({
      operation,
    }: {
      operation: (dart: DartApi) => Promise<unknown>;
    }) =>
      actions.run({
        account: ACCOUNT,
        unlock: async () => {
          worker.unlockAs(ACCOUNT);
          return { keepUnlocked: false };
        },
        operation,
      }),
    executeWithStoredKey: () => {
      throw new Error('executeWithStoredKey called');
    },
  };
  return { useConfidentialKey: () => value };
});
vi.mock('@/hooks/useTransaction', () => ({
  useTransaction: () => ({ submitTransaction: vi.fn(), bindSigner: vi.fn() }),
}));
vi.mock('@/hooks/useChainRecords', () => ({
  useChainRecordStore: () => ({}),
}));
vi.mock('@/hooks/useAsset', () => ({
  useAsset: () => ({
    refreshRegisteredAssets: vi.fn(),
    getAssetDetails: vi.fn(),
    checkStateHealth: vi.fn(),
  }),
}));
vi.mock('@/hooks/useKeyHolderBounds', () => ({
  useKeyHolderBounds: () => ({ getBounds: vi.fn() }),
}));

const { SettlementProvider } = await import('../SettlementProvider');
const { SettlementContext } = await import('../SettlementContext');

describe('SettlementProvider.decryptSettlement: the step at the operation end', () => {
  let ctx: SettlementContextValue | null | undefined = null;

  function Probe() {
    ctx = useContext(SettlementContext);
    return null;
  }

  beforeEach(() => {
    stubLocalStorage();
    events.length = 0;
    worker.account = null;
    worker.current = null;
    service.fail = null;
    ctx = null;
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function decrypt() {
    const root = await createHostlessRoot();
    await root.render(h(SettlementProvider, null, h(Probe)));
    const outcome = ctx!
      .decryptSettlement({
        settlementId: '7',
        legId: 0,
        atOperationEnd: () =>
          events.push(`step (keys held: ${worker.unlockedAccount() !== null})`),
      })
      .then(
        (r) => ({ ok: true as const, legId: r.leg.legId }),
        (err: unknown) => ({ ok: false as const, err }),
      );
    let result: Awaited<typeof outcome> | null = null;
    await act(async () => {
      result = await outcome;
    });
    await root.unmount();
    return result!;
  }

  it('runs it inside the keyed operation, before the one-operation lock, when the read succeeds', async () => {
    const result = await decrypt();
    expect(result).toEqual({ ok: true, legId: 0 });
    expect(events).toEqual([
      'decrypt (keys held: true)',
      'step (keys held: true)',
      'lock',
    ]);
  });

  it('runs it inside the keyed operation, before the one-operation lock, when the read fails', async () => {
    service.fail = new Error('decryption failed');
    const result = await decrypt();
    expect(result).toEqual({ ok: false, err: service.fail });
    expect(events).toEqual([
      'decrypt (keys held: true)',
      'step (keys held: true)',
      'lock',
    ]);
  });
});
