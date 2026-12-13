import type { ChainRecord } from '@/services/confidential/chainRecord';
import { describe, expect, it, vi } from 'vitest';
import {
  MAX_CHAIN_RECORDS,
  createChainRecordStore,
  scopeKey,
} from '../chainRecordStore';

const record = (blockNumber: number): ChainRecord => ({
  envelope: {
    call: 'receiverClaim',
    source: 'transaction',
    txHash: '0x01',
    blockHash: '0x02',
    blockNumber,
    txIndex: 0,
    final: true,
    signer: '5S',
    fee: null,
    protocolFee: null,
  },
  proof: null,
  updates: [],
  details: null,
});

const REF = '0x' + 'AB'.repeat(32);
const leg = { settlementId: REF, legId: 0 };

describe('chainRecordStore', () => {
  it('keeps records by scope, newest first, comparing hex in lower case', () => {
    const store = createChainRecordStore(() => 5);
    store.remember(record(1), [leg, { settlementId: REF }]);
    store.remember(record(2), [{ ...leg, settlementId: REF.toLowerCase() }]);
    store.remember(record(3), [{ assetId: '7' }]);
    expect(
      store.recordsFor(leg).map((r) => r.record.envelope.blockNumber),
    ).toEqual([2, 1]);
    expect(store.recordsFor({ settlementId: REF }).map((r) => r.id)).toEqual([
      1,
    ]);
    expect(store.recordsFor({ assetId: '7' })[0].at).toBe(5);
    expect(store.recordsFor({ accountPublicKey: '0x01' })).toEqual([]);
  });

  it('returns the same array until the store changes, and notifies', () => {
    const store = createChainRecordStore();
    const listener = vi.fn();
    store.subscribe(listener);
    store.remember(record(1), [leg]);
    const first = store.recordsFor(leg);
    expect(store.recordsFor(leg)).toBe(first);
    store.remember(record(2), [leg]);
    expect(store.recordsFor(leg)).not.toBe(first);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it(`keeps at most ${MAX_CHAIN_RECORDS}, dropping the oldest`, () => {
    const store = createChainRecordStore();
    for (let i = 0; i < MAX_CHAIN_RECORDS + 5; i++) {
      store.remember(record(i), [leg]);
    }
    const kept = store.recordsFor(leg);
    expect(kept).toHaveLength(MAX_CHAIN_RECORDS);
    expect(kept.at(-1)!.record.envelope.blockNumber).toBe(5);
  });

  it('clears', () => {
    const store = createChainRecordStore();
    store.remember(record(1), [leg]);
    store.clear();
    expect(store.recordsFor(leg)).toEqual([]);
  });

  it('names each scope apart', () => {
    expect(
      new Set([
        scopeKey(leg),
        scopeKey({ settlementId: REF }),
        scopeKey({ accountPublicKey: '0x01', assetId: '1' }),
        scopeKey({ accountPublicKey: '0x01' }),
        scopeKey({ assetId: '1' }),
      ]).size,
    ).toBe(5);
  });
});
