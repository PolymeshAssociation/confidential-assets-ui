/**
 * `useTransferScan` run by run: a scan is bound to the key selected when it starts. A result
 * that ends after another key was selected, or after Cancel, records nothing and shows nothing.
 * A scan starts by itself only for a key that is already unlocked (no password prompt without a
 * click), and a cancelled prompt is not an error.
 */

import type { StoredScan } from '@/services/storage/inboxStorage';
import type { HostlessHook } from '@/test/hostlessRoot';
import { renderHostlessHook } from '@/test/hostlessRoot';
import { PasswordEntryCancelledError } from '@/utils/error';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const A = { publicKey: '0x' + 'aa'.repeat(32), alias: 'A' };
const B = { publicKey: '0x' + 'bb'.repeat(32), alias: 'B' };

vi.mock('@/services/confidential/dartWorkerClient', async () => {
  const { fakeUnlockSource } = await import('@/test/fakeWorker');
  return { dartWorker: fakeUnlockSource() };
});
type Worker = ReturnType<typeof import('@/test/fakeWorker').fakeUnlockSource>;
const worker = async () =>
  (await import('@/services/confidential/dartWorkerClient'))
    .dartWorker as unknown as Worker;

const key = vi.hoisted(() => ({
  selected: null as { publicKey: string; alias: string } | null,
  executeWithKey: null as unknown,
  /** The provider's keep-unlocked state (true once a prompt chose to keep the key unlocked). */
  keepUnlocked: true,
}));
const recorded = vi.hoisted(
  () => [] as { account: string; discovered: unknown[] }[],
);
const stable = vi.hoisted(() => ({
  polymesh: { polkadotApi: {}, genesisHash: '0xgen' },
  indexer: {
    client: {},
    lastProcessedHeight: 10,
    refresh: async () => {},
  },
  settlement: {
    recordDiscoveredTransfers: (account: string, discovered: unknown[]) =>
      recorded.push({ account, discovered }),
  },
}));
vi.mock('@/hooks/useConfidentialKey', () => ({
  useConfidentialKey: () => ({
    selectedKey: key.selected,
    executeWithKey: key.executeWithKey,
    keepUnlocked: key.keepUnlocked,
  }),
}));
vi.mock('@/hooks/usePolymesh', () => ({ usePolymesh: () => stable.polymesh }));
vi.mock('@/hooks/useIndexer', () => ({ useIndexer: () => stable.indexer }));
vi.mock('@/hooks/useSettlement', () => ({
  useSettlement: () => stable.settlement,
}));

/** The device's record for each key: one leg named after the key. */
const storedFor = (account: string): StoredScan => ({
  version: 1,
  cursor: null,
  scannedAt: 0,
  legs: [{ settlementId: account, legId: 0, roles: ['receiver'] }],
});
vi.mock('@/services/storage/inboxStorage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/storage/inboxStorage')>()),
  loadScan: (_genesis: string, account: string) => storedFor(account),
}));

/** Each scan waits for the test: `finish` ends it with the key's new leg, `fail` with an error. */
const scans = vi.hoisted(
  () =>
    [] as {
      account: string;
      finish: () => void;
      fail: (e: unknown) => void;
    }[],
);
vi.mock('@/services/confidential/transferScan', () => ({
  runTransferScan: (p: { accountPublicKey: string }) =>
    new Promise((resolve, reject) => {
      const account = p.accountPublicKey;
      const leg = { settlementId: account, legId: 1, roles: ['sender'] };
      scans.push({
        account,
        finish: () =>
          resolve({
            result: {
              scanned: 3,
              undecodable: 0,
              found: [{ ...leg, createdAtMs: 1 }],
            },
            finalizedNumber: 9,
            stored: {
              ...storedFor(account),
              legs: [...storedFor(account).legs, leg],
            },
            discovered: [{ settlementId: account, roles: ['sender'] }],
          }),
        fail: reject,
      });
    }),
}));

type Scan = ReturnType<typeof import('../useTransferScan').useTransferScan>;

describe('useTransferScan', () => {
  let w: Worker;
  let hook: HostlessHook<Scan>;
  let keep: boolean;

  const render = async () => {
    const { useTransferScan } = await import('../useTransferScan');
    hook = await renderHostlessHook(useTransferScan);
  };
  const select = async (next: typeof B) => {
    key.selected = next;
    await hook.rerender();
  };
  /** Starts a scan; `done` ends with it. */
  const startScan = async () => {
    let done!: Promise<void>;
    await act(async () => {
      done = hook.current().scan();
    });
    return { done };
  };
  const settle = (s: Promise<void>) => act(async () => s);
  const legsShown = () =>
    hook.current().found.map((l) => `${l.settlementId}/${l.legId}`);

  beforeEach(async () => {
    const { fakeExecuteWithKey } = await import('@/test/fakeWorker');
    w = await worker();
    w.set(null);
    keep = true;
    key.selected = A;
    key.keepUnlocked = true;
    key.executeWithKey = fakeExecuteWithKey(w, {
      account: () => key.selected?.publicKey ?? null,
      keepUnlocked: () => keep,
    });
    recorded.length = 0;
    scans.length = 0;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(async () => {
    await hook?.unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('records what the key found and shows its legs', async () => {
    await render();
    const { done } = await startScan();
    expect(hook.current().running).toBe(true);
    await act(async () => scans[0]!.finish());
    await settle(done);
    expect(recorded).toEqual([
      {
        account: A.publicKey,
        discovered: [{ settlementId: A.publicKey, roles: ['sender'] }],
      },
    ]);
    expect(legsShown()).toEqual([`${A.publicKey}/0`, `${A.publicKey}/1`]);
    expect(hook.current().lastScan).toMatchObject({ scanned: 3, found: 1 });
    expect(hook.current().running).toBe(false);
  });

  it('another key selected mid-scan: the result is dropped, recorded for nobody', async () => {
    await render();
    const { done } = await startScan();
    expect(scans[0]!.account).toBe(A.publicKey);
    await select(B);
    await act(async () => scans[0]!.finish());
    await settle(done);
    expect(recorded).toEqual([]);
    expect(legsShown()).toEqual([`${B.publicKey}/0`]);
    expect(hook.current().lastScan).toBeNull();
    expect(hook.current().running).toBe(false);
  });

  it('Cancel mid-scan: the result is dropped', async () => {
    await render();
    const { done } = await startScan();
    await act(async () => hook.current().cancel());
    await act(async () => scans[0]!.finish());
    await settle(done);
    expect(recorded).toEqual([]);
    expect(legsShown()).toEqual([`${A.publicKey}/0`]);
    expect(hook.current().error).toBeNull();
    expect(hook.current().running).toBe(false);
  });

  it('a failed scan shows its error; a cancelled password prompt does not', async () => {
    await render();
    let { done } = await startScan();
    await act(async () => scans[0]!.fail(new Error('indexer down')));
    await settle(done);
    expect(hook.current().error).toBe('indexer down');
    expect(recorded).toEqual([]);

    ({ done } = await startScan());
    // A new scan clears the last error.
    expect(hook.current().error).toBeNull();
    await act(async () => scans[1]!.fail(new PasswordEntryCancelledError()));
    await settle(done);
    expect(hook.current().error).toBeNull();
    expect(hook.current().running).toBe(false);
  });

  it('starts by itself only for a key already unlocked, once per key', async () => {
    // Locked: no scan (it would ask for the password).
    await render();
    expect(scans).toHaveLength(0);
    // Another account unlocked: still none for this key.
    await act(async () => w.set(B.publicKey));
    expect(scans).toHaveLength(0);

    await act(async () => w.set(A.publicKey));
    expect(scans.map((s) => s.account)).toEqual([A.publicKey]);
    await act(async () => scans[0]!.finish());
    // Locked and unlocked again: not a second time for the same key.
    await act(async () => w.set(null));
    await act(async () => w.set(A.publicKey));
    expect(scans).toHaveLength(1);
  });
  it('does not start inside a one-operation unlock: only once the key is kept unlocked', async () => {
    // Another action unlocked the key for its one operation: a scan started now would hold
    // the keys after it, and lock them under what that action shows.
    key.keepUnlocked = false;
    await render();
    await act(async () => w.set(A.publicKey));
    expect(scans).toHaveLength(0);

    key.keepUnlocked = true;
    await hook.rerender();
    expect(scans.map((s) => s.account)).toEqual([A.publicKey]);
  });
});
