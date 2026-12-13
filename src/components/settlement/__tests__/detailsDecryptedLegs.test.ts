/**
 * `SettlementDetailsModal` wired to `useDecryptedLegs` over a fake worker: each read calls
 * `begin`, its steps, `ended` once its keyed operation is over and `end` last, so a
 * one-operation unlock shows its own legs, and a lock after the operation returned clears them.
 * Mantine renders only element children (no host elements) and each `LegCard` is a stand-in
 * that records what it would show.
 */

import type { DecryptedLegsScreen } from '@/services/session/decryptedLegsScreen';
import { createHostlessRoot } from '@/test/hostlessRoot';
import type { DecryptedLegResult } from '@/types/settlement';
import type { ReactNode } from 'react';
import {
  act,
  Children,
  Fragment,
  createElement as h,
  isValidElement,
} from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ACCOUNT = '0x' + 'aa'.repeat(32);

/** Calls to the screen (`begin`, `step`, `ended`, `end`) and the worker's locks, in order. */
const events = vi.hoisted(() => [] as string[]);

/** The last props of each leg's card, and the hook's last answer. */
const seen = vi.hoisted(() => ({
  cards: new Map<
    number,
    {
      legId: number;
      decrypted?: unknown;
      failedReason?: string;
      onRetryDecrypt?: () => Promise<void>;
    }
  >(),
  lockedOut: false,
}));

const settlement = vi.hoisted(() => ({
  decryptAllLegs: (() => Promise.resolve()) as (p: {
    onLegDecrypted: (r: DecryptedLegResult) => void;
  }) => Promise<void>,
  decryptSettlement: (() => Promise.reject(new Error('unused'))) as (p: {
    legId: number;
    atOperationEnd?: () => void;
  }) => Promise<unknown>,
  ensureAssetDetails: (() => Promise.resolve()) as () => Promise<void>,
}));

vi.mock('@mantine/core', () => {
  // Only element children: text would need host nodes.
  const box = ({ children }: { children?: ReactNode }) =>
    h(
      Fragment,
      null,
      ...Children.toArray(children).filter((c) => isValidElement(c)),
    );
  return Object.fromEntries(
    [
      'Accordion',
      'ActionIcon',
      'Alert',
      'Badge',
      'Button',
      'Group',
      'Loader',
      'Modal',
      'Paper',
      'Stack',
      'Text',
      'Tooltip',
    ].map((name) => [name, box]),
  );
});
vi.mock('@tabler/icons-react', () => {
  const icon = () => null;
  return {
    IconAlertCircle: icon,
    IconInfoCircle: icon,
    IconLock: icon,
    IconLockOpen: icon,
    IconRefresh: icon,
  };
});
vi.mock('@/components/common/CopyIconButton', () => ({
  CopyIconButton: () => null,
}));
vi.mock('@/components/AssetDetailsDrawer', () => ({
  AssetDetailsDrawer: () => null,
}));
vi.mock('@/components/status', () => ({ SettlementStatusBadge: () => null }));
vi.mock('../IndexerFinalizedLegs', () => ({
  IndexerFinalizedLegs: () => null,
}));
vi.mock('../details/LegCard', () => ({
  LegCard: (props: { legId: number }) => {
    seen.cards.set(props.legId, props);
    return null;
  },
}));

vi.mock('@/services/confidential/dartWorkerClient', async () => {
  const { fakeUnlockSource } = await import('@/test/fakeWorker');
  return { dartWorker: fakeUnlockSource() };
});
vi.mock('@/hooks/useDecryptedLegs', async (importOriginal) => {
  const real =
    await importOriginal<typeof import('@/hooks/useDecryptedLegs')>();
  const logged = new WeakMap<object, DecryptedLegsScreen<unknown>>();
  return {
    useDecryptedLegs: (account: string | null, scope: unknown) => {
      const result = real.useDecryptedLegs<unknown>(account, scope);
      seen.lockedOut = result.lockedOut;
      let screen = logged.get(result.screen);
      if (!screen) {
        const s = result.screen;
        screen = {
          ...s,
          begin: (kind) => {
            events.push(`begin ${kind}`);
            return s.begin(kind);
          },
          step: (token, legId) => {
            events.push(`step ${legId}`);
            s.step(token, legId);
          },
          ended: (token) => {
            events.push('ended');
            s.ended(token);
          },
          end: (token) => {
            events.push('end');
            s.end(token);
          },
        };
        logged.set(result.screen, screen);
      }
      return { ...result, screen };
    },
  };
});

const keys = vi.hoisted(() => ({
  selectedKey: { publicKey: '0x' + 'aa'.repeat(32) },
  keys: [],
}));
vi.mock('@/hooks/useConfidentialKey', () => ({
  useConfidentialKey: () => keys,
}));
// Every hook answers with the same objects on each render, as the app's contexts do.
const polymesh = vi.hoisted(() => ({ polkadotApi: {} }));
vi.mock('@/hooks/usePolymesh', () => ({ usePolymesh: () => polymesh }));
const asset = vi.hoisted(() => ({
  assetDetailsMap: new Map(),
  registeredAssets: [],
  freezeStates: new Map(),
  ensureAssetDetails: () => settlement.ensureAssetDetails(),
}));
vi.mock('@/hooks/useAsset', () => ({ useAsset: () => asset }));
const notification = vi.hoisted(() => ({ showSuccess: () => {} }));
vi.mock('@/hooks/useNotification', () => ({
  useNotification: () => notification,
}));
const lookups = vi.hoisted(() => ({ lookups: new Map(), retry: () => {} }));
vi.mock('@/hooks/usePartyAccounts', () => ({
  usePartyAccounts: () => lookups,
}));
const isStateLocked = vi.hoisted(() => () => false);
vi.mock('@/hooks/useStateLocks', () => ({
  useStateLocks: () => isStateLocked,
}));
vi.mock('@/hooks/useSettlement', () => {
  const details = {
    status: 'Pending',
    pendingAffirmations: 2,
    pendingFinalizations: 0,
    memo: null,
    legIds: [0, 1],
    legAffirmations: new Map(),
    encryptedLegs: new Map(),
  };
  const value = {
    decryptAllLegs: (p: Parameters<typeof settlement.decryptAllLegs>[0]) =>
      settlement.decryptAllLegs(p),
    decryptSettlement: (
      p: Parameters<typeof settlement.decryptSettlement>[0],
    ) => settlement.decryptSettlement(p),
    querySettlementDetails: async () => details,
  };
  return { useSettlement: () => value };
});

const { dartWorker } = (await import(
  '@/services/confidential/dartWorkerClient'
)) as unknown as {
  dartWorker: { set(account: string | null): void };
};
const { SettlementDetailsModal } = await import('../SettlementDetailsModal');

/** A worker lock, logged with the screen's calls. */
function lock() {
  events.push('lock');
  dartWorker.set(null);
}

function leg(legId: number) {
  return {
    legId,
    assetId: '1',
    amount: 5n,
    senderEncryptionKey: null,
    receiverEncryptionKey: null,
  };
}

function decrypted(legId: number): DecryptedLegResult {
  return {
    legId,
    status: 'success',
    leg: leg(legId),
    roles: [],
  } as unknown as DecryptedLegResult;
}

/** A promise and its `resolve`. */
function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('SettlementDetailsModal: the decrypted legs follow the worker', () => {
  beforeEach(() => {
    events.length = 0;
    seen.cards.clear();
    seen.lockedOut = false;
    dartWorker.set(null);
    settlement.ensureAssetDetails = () => Promise.resolve();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function open() {
    const root = await createHostlessRoot();
    await root.render(
      h(SettlementDetailsModal, {
        opened: true,
        onClose: () => {},
        settlementId: '7',
      }),
    );
    return root;
  }

  it('shows the legs a one-operation unlock read, after its own lock', async () => {
    settlement.decryptAllLegs = async ({ onLegDecrypted }) => {
      dartWorker.set(ACCOUNT);
      onLegDecrypted(decrypted(0));
      onLegDecrypted(decrypted(1));
      lock();
    };
    const root = await open();

    expect(events).toEqual([
      'begin all',
      'step 0',
      'step 1',
      'lock',
      'ended',
      'end',
    ]);
    expect(seen.cards.get(0)?.decrypted).toBeDefined();
    expect(seen.cards.get(1)?.decrypted).toBeDefined();
    expect(seen.lockedOut).toBe(false);
    await root.unmount();
  });

  it('clears the legs when a lock comes after the keyed operation returned, while asset details load', async () => {
    const assetDetails = deferred();
    settlement.ensureAssetDetails = () => assetDetails.promise;
    settlement.decryptAllLegs = async ({ onLegDecrypted }) => {
      dartWorker.set(ACCOUNT);
      onLegDecrypted(decrypted(0));
    };
    const root = await open();
    expect(events).toEqual(['begin all', 'step 0', 'ended']);

    await act(async () => {
      lock();
      assetDetails.resolve();
    });

    expect(events).toEqual(['begin all', 'step 0', 'ended', 'lock', 'end']);
    expect(seen.cards.get(0)?.decrypted).toBeUndefined();
    expect(seen.lockedOut).toBe(true);
    await root.unmount();
  });

  it('keeps the other legs through a one-leg retry and its own lock, on failure and on success', async () => {
    settlement.decryptAllLegs = async ({ onLegDecrypted }) => {
      dartWorker.set(ACCOUNT);
      onLegDecrypted(decrypted(0));
      onLegDecrypted({
        legId: 1,
        status: 'failed',
        error: 'no bounds',
      } as DecryptedLegResult);
      lock();
    };
    const root = await open();
    expect(seen.cards.get(0)?.decrypted).toBeDefined();
    expect(seen.cards.get(1)?.failedReason).toBe('no bounds');

    // A retry of leg 1 as `decryptSettlement` runs it: unlocked for one operation, the step
    // inside it (also when it fails), the lock after it.
    let read: () => Promise<unknown> = async () => {
      throw new Error('still no bounds');
    };
    settlement.decryptSettlement = async ({ atOperationEnd }) => {
      dartWorker.set(ACCOUNT);
      try {
        try {
          return await read();
        } finally {
          atOperationEnd?.();
        }
      } finally {
        lock();
      }
    };

    events.length = 0;
    await act(async () => {
      await seen.cards.get(1)!.onRetryDecrypt!();
    });
    expect(events).toEqual(['begin one', 'step 1', 'lock', 'ended', 'end']);
    expect(seen.cards.get(1)?.failedReason).toBe('still no bounds');
    expect(seen.cards.get(0)?.decrypted).toBeDefined();

    read = async () => ({ leg: leg(1), roles: [] });
    events.length = 0;
    await act(async () => {
      await seen.cards.get(1)!.onRetryDecrypt!();
    });
    expect(events).toEqual(['begin one', 'step 1', 'lock', 'ended', 'end']);
    expect(seen.cards.get(0)?.decrypted).toBeDefined();
    expect(seen.cards.get(1)?.decrypted).toBeDefined();
    expect(seen.lockedOut).toBe(false);
    await root.unmount();
  });
});
