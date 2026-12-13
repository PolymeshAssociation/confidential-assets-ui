/**
 * `ConfidentialKeyProvider` wired to a fake worker: "Keep unlocked" is in force before the
 * worker unlocks, so an action that the unlock itself starts (a page's automatic scan) keeps
 * the keys unlocked when it ends.
 */

import type { ConfidentialKeyContextValue } from '@/context/confidential-key';
import type { DartApi } from '@/services/confidential/dartApi';
import {
  SELECTED_KEY_STORAGE_KEY,
  keyRecordKey,
} from '@/services/storage/keys';
import { createHostlessRoot } from '@/test/hostlessRoot';
import { stubLocalStorage } from '@/test/memoryStorage';
import type { ConfidentialKeyRecordV2 } from '@/types/storage';
import { act, createElement as h, useContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ACCOUNT = '0x' + 'aa'.repeat(32);
const ENCRYPTION = '0x' + 'bb'.repeat(32);

/** The worker client's unlock state; `unlock` tells the listeners before it resolves. */
const worker = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let nextSession = 1;
  const w = {
    account: null as string | null,
    current: null as number | null,
    publicKey: '',
    notify: () => listeners.forEach((l) => l()),
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    unlockedAccount: () => w.account,
    session: () => w.current,
    keyedCallInFlight: () => false,
    api: () => ({}) as DartApi,
    unlock: async () => {
      w.account = w.publicKey;
      w.current = nextSession++;
      w.notify();
      return { accountPublicKey: w.publicKey, encryptionPublicKey: '0x' };
    },
    lock: async () => {
      w.locks += 1;
      w.account = null;
      w.current = null;
      w.notify();
    },
    locks: 0,
    terminate: () => {},
  };
  return w;
});

/** The props of the password modal's last render. */
const modal = vi.hoisted(() => ({
  props: null as null | {
    opened: boolean;
    onSubmit: (password: string, keep: boolean) => Promise<void>;
  },
}));

vi.mock('@/services/confidential/dartWorkerClient', () => ({
  dartWorker: worker,
}));
vi.mock('@/hooks/useDemoGate', () => ({ useDemoGate: () => ({ ok: false }) }));
vi.mock('@/components', () => ({
  PasswordModal: (props: typeof modal.props) => {
    modal.props = props;
    return null;
  },
  ChangePasswordModal: () => null,
}));

const { ConfidentialKeyProvider } = await import('../ConfidentialKeyProvider');
const { ConfidentialKeyContext } = await import('../ConfidentialKeyContext');

function storeSelectedKey(storage: Storage) {
  const record: ConfidentialKeyRecordV2 = {
    version: 2,
    name: 'Alice',
    public: { account: ACCOUNT, encryption: ENCRYPTION },
    keyFile: 'key file',
    account: 0,
    metadata: { created: 1 },
  };
  storage.setItem(keyRecordKey(ACCOUNT), JSON.stringify(record));
  storage.setItem(SELECTED_KEY_STORAGE_KEY, ACCOUNT);
}

/** An operation that stays pending until `finish()`. */
function pendingOperation() {
  let finish: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { operation: () => done, finish };
}

describe('ConfidentialKeyProvider: keep unlocked', () => {
  let ctx: ConfidentialKeyContextValue | null | undefined;

  beforeEach(() => {
    storeSelectedKey(stubLocalStorage());
    worker.publicKey = ACCOUNT;
    worker.account = null;
    worker.current = null;
    worker.locks = 0;
    modal.props = null;
    ctx = null;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function Probe() {
    ctx = useContext(ConfidentialKeyContext);
    return null;
  }

  it('is in force for an action the unlock starts, so that action does not lock when it ends', async () => {
    const root = await createHostlessRoot();
    await root.render(h(ConfidentialKeyProvider, null, h(Probe)));
    expect(ctx?.selectedKey?.publicKey).toBe(ACCOUNT);

    // A page's automatic scan, started the moment the worker reports the unlock. It ends
    // after the action that asked for the password.
    const scan = pendingOperation();
    let scanDone: Promise<void> | null = null;
    const stop = worker.subscribe(() => {
      if (worker.account === ACCOUNT && scanDone === null) {
        scanDone = ctx!.executeWithKey({ operation: scan.operation });
      }
    });

    let first: Promise<string> | null = null;
    await act(async () => {
      first = ctx!.executeWithKey({ operation: async () => 'read' });
    });
    expect(modal.props?.opened).toBe(true);

    await act(async () => {
      await modal.props!.onSubmit('password', true);
    });
    await expect(first!).resolves.toBe('read');
    expect(scanDone).not.toBeNull();
    await act(async () => {
      scan.finish();
      await scanDone;
    });
    stop();

    expect(worker.locks).toBe(0);
    expect(worker.unlockedAccount()).toBe(ACCOUNT);
    expect(ctx!.keepUnlocked).toBe(true);

    // Ends the keep-unlocked window (no timer left behind).
    await act(async () => {
      await ctx!.lockKey();
    });
    await root.unmount();
  });

  it('locks when the last action ends without it', async () => {
    const root = await createHostlessRoot();
    await root.render(h(ConfidentialKeyProvider, null, h(Probe)));

    let first: Promise<string> | null = null;
    await act(async () => {
      first = ctx!.executeWithKey({ operation: async () => 'read' });
    });
    await act(async () => {
      await modal.props!.onSubmit('password', false);
    });
    await expect(first!).resolves.toBe('read');

    expect(worker.locks).toBe(1);
    expect(worker.unlockedAccount()).toBeNull();
    expect(ctx!.keepUnlocked).toBe(false);
    await root.unmount();
  });
});
