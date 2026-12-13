/**
 * The views that hold decrypted values (or a key's roles) reset when the key changes, in an
 * effect. The render after the switch comes before that effect: none of them may show the
 * earlier key's values in it. Each case shows a value for key A, selects key B, and looks at
 * every render after the switch.
 *
 * For the views that follow the worker, the value is a one-operation unlock's own result (the
 * worker is locked already, so selecting another key notifies nobody): the case where only the
 * reset can clear it.
 */

import type { DecryptedLegsScreen } from '@/services/session/decryptedLegsScreen';
import { createHostlessRoot } from '@/test/hostlessRoot';
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const A = { publicKey: '0x' + 'aa'.repeat(32), alias: 'A' };
const B = { publicKey: '0x' + 'bb'.repeat(32), alias: 'B' };

const key = vi.hoisted(() => ({
  selected: null as { publicKey: string; alias: string } | null,
}));

vi.mock('@/services/confidential/dartWorkerClient', async () => {
  const { fakeUnlockSource } = await import('@/test/fakeWorker');
  return { dartWorker: fakeUnlockSource() };
});
type Worker = {
  set(account: string | null): void;
  unlockedAccount(): string | null;
  subscribe(l: () => void): () => void;
};
const worker = async () =>
  (await import('@/services/confidential/dartWorkerClient'))
    .dartWorker as unknown as Worker;

/** A one-operation unlock: unlocks the selected key, runs, and locks before returning. */
const executeWithKey = async ({
  operation,
}: {
  operation: (dart: unknown) => Promise<unknown>;
}) => {
  const w = await worker();
  w.set(key.selected!.publicKey);
  const out = await operation({});
  w.set(null);
  return out;
};

// The same values on every render, as the providers give.
const stable = vi.hoisted(() => ({
  polymesh: { polkadotApi: {}, genesisHash: '0xgen' },
  indexer: {
    client: {},
    status: { state: 'ready' },
    lastProcessedHeight: 10,
    refresh: async () => {},
  },
  bounds: { getBounds: async () => ({ maxAmount: 100n, maxAssetId: 9 }) },
  asset: {
    ensureAssetDetails: async () => {},
    getAssetDetails: async () => null,
  },
  settlement: { recordDiscoveredTransfers: () => {} },
}));
vi.mock('@/hooks/useConfidentialKey', () => ({
  useConfidentialKey: () => ({ selectedKey: key.selected, executeWithKey }),
}));
vi.mock('@/hooks/usePolymesh', () => ({ usePolymesh: () => stable.polymesh }));
vi.mock('@/hooks/useIndexer', () => ({ useIndexer: () => stable.indexer }));
vi.mock('@/hooks/useKeyHolderBounds', () => ({
  useKeyHolderBounds: () => stable.bounds,
}));
vi.mock('@/hooks/useAsset', () => ({ useAsset: () => stable.asset }));
vi.mock('@/hooks/useSettlement', () => ({
  useSettlement: () => stable.settlement,
}));
vi.mock('@/hooks/useUnlockedAccount', () => ({
  // Never the selected key: no scan starts by itself.
  useUnlockedAccount: () => null,
}));

/** Each key's value, named after it. */
const amountOf = (publicKey: string) => (publicKey === A.publicKey ? 1n : 2n);

vi.mock('@/services/indexer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/indexer')>()),
  fetchSettlementLegs: async () => ({
    legs: [{ legId: 0, encryptedData: '0x0102' }],
  }),
}));
vi.mock('@/services/confidential/settlement', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/confidential/settlement')
  >()),
  decryptEncryptedLegLazily: async (legId: number) => ({
    leg: {
      legId,
      assetId: '7',
      amount: String(amountOf(key.selected!.publicKey)),
    },
  }),
}));
vi.mock('@/services/confidential/oversightScan', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/confidential/oversightScan')
  >()),
  runFinishedScan: async (p: { accountPublicKey: string }) => ({
    legs: [{ settlementId: p.accountPublicKey, legId: 0 }],
    scanned: 1,
    unreadable: 0,
    complete: true,
  }),
}));
/** The device's record of each key's roles: one leg named after the key. */
const storedFor = (account: string) => ({
  version: 1,
  cursor: null,
  scannedAt: 0,
  legs: [{ settlementId: account, legId: 0, roles: ['receiver'] }],
});
vi.mock('@/services/storage/inboxStorage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/storage/inboxStorage')>()),
  loadScan: (_genesis: string, account: string) => storedFor(account),
}));
vi.mock('@/services/storage/oversightStorage', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/storage/oversightStorage')
  >()),
  loadOversightScan: (_genesis: string, account: string) => storedFor(account),
}));

// The activity walk: one row named after the key.
vi.mock('@/services/confidential/accountHistory', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/confidential/accountHistory')
  >()),
  walkAccountHistory: async () => ({
    rows: [{ account: key.selected!.publicKey }],
    checkpoint: { commitment: '0xc' },
    settled: null,
    end: { kind: 'complete' },
  }),
}));
vi.mock('@/services/confidential/chainRegistration', () => ({
  chainLeavesReader: () => ({}),
  findChainRegistration: async () => ({
    kind: 'found',
    registration: { leafIndex: 0 },
  }),
}));
vi.mock('@/services/confidential/dartApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/confidential/dartApi')>()),
  assertWorkerHolds: async () => {},
}));
vi.mock('@/services/confidential/finalizedBlock', () => ({
  readFinalizedBlock: async () => ({ number: 1 }),
}));
vi.mock('@/services/storage/registrationLeafStorage', () => ({
  loadRegistrationLeaf: () => null,
  saveRegistrationLeaf: () => {},
}));

/** Renders `use` in a probe and records what each render returned. */
async function harness<R>(use: () => R) {
  const renders: R[] = [];
  const Probe = () => {
    renders.push(use());
    return null;
  };
  const root = await createHostlessRoot();
  await root.render(h(Probe));
  return {
    renders,
    last: () => renders[renders.length - 1]!,
    /** Selects `next` and returns the renders after the switch. */
    async select(next: typeof B) {
      const from = renders.length;
      key.selected = next;
      await root.render(h(Probe));
      return renders.slice(from);
    },
    unmount: () => root.unmount(),
  };
}

describe('no render after a key switch shows the earlier key’s values', () => {
  let unmount: (() => Promise<void>) | null = null;

  beforeEach(async () => {
    key.selected = A;
    (await worker()).set(null);
  });
  afterEach(async () => {
    await unmount?.();
    unmount = null;
    vi.unstubAllGlobals();
  });

  it('transfer details (useDecryptedLegs)', async () => {
    const { useDecryptedLegs } = await import('../useDecryptedLegs');
    let screen: DecryptedLegsScreen<string> | null = null;
    const t = await harness(() => {
      const r = useDecryptedLegs<string>(key.selected!.publicKey, 'X');
      screen = r.screen;
      return r.legs;
    });
    unmount = t.unmount;
    // A one-operation read: unlocked for its step, locked before it returns.
    await act(async () => {
      const w = await worker();
      const s = screen!;
      const token = s.begin('all');
      w.set(A.publicKey);
      s.step(token, 0);
      s.show(token, 0, 'A amount');
      w.set(null);
      s.ended(token);
      s.end(token);
    });
    expect(t.last().get(0)).toBe('A amount');
    const after = await t.select(B);
    expect(after.length).toBeGreaterThan(0);
    expect(after.some((legs) => legs.size > 0)).toBe(false);
  });

  it('activity (useAssetActivity)', async () => {
    const { useAssetActivity } = await import('../useAssetActivity');
    let load: () => Promise<void> = async () => {};
    const t = await harness(() => {
      const r = useAssetActivity('7');
      load = r.load;
      return r.rows as unknown as { account: string }[];
    });
    unmount = t.unmount;
    await act(() => load());
    expect(t.last()[0]?.account).toBe(A.publicKey);
    const after = await t.select(B);
    expect(after.length).toBeGreaterThan(0);
    expect(after.some((rows) => rows[0]?.account === A.publicKey)).toBe(false);
  });

  it('finalized legs from the indexer (useIndexerFinalizedLegs)', async () => {
    const { useIndexerFinalizedLegs } = await import(
      '../useIndexerFinalizedLegs'
    );
    let decrypt: () => Promise<void> = async () => {};
    const t = await harness(() => {
      const r = useIndexerFinalizedLegs('1');
      decrypt = r.decrypt;
      return r.legs;
    });
    unmount = t.unmount;
    await act(() => decrypt());
    expect(t.last()?.[0]).toMatchObject({ details: { amount: '1' } });
    const after = await t.select(B);
    expect(after.length).toBeGreaterThan(0);
    expect(after.some((legs) => legs !== null)).toBe(false);
  });

  it('finished oversight legs (useFinishedOversightLegs)', async () => {
    const { useFinishedOversightLegs } = await import(
      '../useFinishedOversightLegs'
    );
    let run: (more: boolean) => Promise<void> = async () => {};
    const t = await harness(() => {
      const r = useFinishedOversightLegs();
      run = r.run;
      return r.walk;
    });
    unmount = t.unmount;
    await act(() => run(false));
    expect(t.last()?.legs[0]?.settlementId).toBe(A.publicKey);
    const after = await t.select(B);
    expect(after.length).toBeGreaterThan(0);
    expect(
      after.some((walk) => walk?.legs[0]?.settlementId === A.publicKey),
    ).toBe(false);
  });

  it('the console’s stored roles (useOversightScan)', async () => {
    const { useOversightScan } = await import('../useOversightScan');
    const t = await harness(() => useOversightScan().stored);
    unmount = t.unmount;
    expect(t.last()?.legs[0]?.settlementId).toBe(A.publicKey);
    const after = await t.select(B);
    expect(
      after.some((stored) => stored?.legs[0]?.settlementId === A.publicKey),
    ).toBe(false);
    expect(t.last()?.legs[0]?.settlementId).toBe(B.publicKey);
  });

  it('the transfer scan’s stored roles (useTransferScan)', async () => {
    const { useTransferScan } = await import('../useTransferScan');
    const t = await harness(() => useTransferScan().found);
    unmount = t.unmount;
    expect(t.last()[0]?.settlementId).toBe(A.publicKey);
    const after = await t.select(B);
    expect(after.some((found) => found[0]?.settlementId === A.publicKey)).toBe(
      false,
    );
    expect(t.last()[0]?.settlementId).toBe(B.publicKey);
  });
});
