import type { AccountStateUpdateEvent } from '@/services/transaction/events';
import {
  extrinsicSuccess,
  fakeApi,
  transactionFeePaid,
} from '@/test/fakeEvents';
import { describe, expect, it } from 'vitest';
import {
  CHAIN_CALLS,
  chainCallOfTag,
  envelopeOf,
  matchAll,
  matchUpdateEvent,
  recordFromIndexerUpdate,
  recordOf,
  stateUpdate,
} from '../chainRecord';

const N = '0x' + 'aa'.repeat(32);
const C = '0x' + 'bb'.repeat(32);
const OTHER = '0x' + 'cc'.repeat(32);
const LEG = { settlementId: '0x' + '77'.repeat(32), legId: 1 };

const event = (
  over: Partial<AccountStateUpdateEvent> = {},
): AccountStateUpdateEvent => ({
  leafIndex: 12n,
  commitment: C,
  kind: 'ReceiverClaim',
  nullifier: N,
  legRef: LEG,
  ...over,
});

const update = (e: AccountStateUpdateEvent | null) =>
  stateUpdate({
    kind: 'ReceiverClaim',
    publicValues: { nullifier: N, updatedCommitment: C },
    rootBlock: 40,
    legRef: LEG,
    event: e,
  });

describe('stateUpdate', () => {
  it('matches when commitment, nullifier and kind agree (any hex case)', () => {
    const u = update(
      event({ commitment: C.toUpperCase().replace('0X', '0x') }),
    );
    expect(u.matches).toBe(true);
    expect(u.event).toEqual({
      leafIndex: '12',
      commitment: C.toUpperCase().replace('0X', '0x'),
      nullifier: N,
      kind: 'ReceiverClaim',
    });
  });

  it('does not match a different commitment, nullifier or kind', () => {
    expect(update(event({ commitment: OTHER })).matches).toBe(false);
    expect(update(event({ nullifier: OTHER })).matches).toBe(false);
    expect(update(event({ kind: 'SenderAffirmation' })).matches).toBe(false);
  });

  it('is unmatched (null) without an event or without the proof side', () => {
    expect(update(null).matches).toBeNull();
    expect(
      stateUpdate({
        kind: 'ReceiverClaim',
        rootBlock: null,
        event: event(),
      }).matches,
    ).toBeNull();
  });

  it('matches a registration by commitment, with no nullifier on either side', () => {
    const u = stateUpdate({
      kind: 'AccountAssetRegistration',
      publicValues: { nullifier: null, updatedCommitment: C },
      rootBlock: null,
      event: event({
        kind: 'AccountAssetRegistration',
        nullifier: null,
        legRef: null,
      }),
      publicAccount: '0x01',
      publicAssetId: '3',
      publicCounter: 0,
    });
    expect(u).toMatchObject({
      matches: true,
      nullifier: null,
      publicAccount: '0x01',
      publicAssetId: '3',
      publicCounter: 0,
    });
  });
});

describe('matchUpdateEvent', () => {
  const events = [
    event({ nullifier: OTHER, commitment: OTHER }),
    event(),
    event({ kind: 'AccountAssetRegistration', nullifier: null, commitment: N }),
  ];
  it('finds the update by nullifier, or a registration by commitment', () => {
    expect(matchUpdateEvent(events, { nullifier: N })).toBe(events[1]);
    expect(matchUpdateEvent(events, { commitment: N })).toBe(events[2]);
    expect(matchUpdateEvent(events, { nullifier: C })).toBeNull();
  });
});

describe('records', () => {
  const api = fakeApi();
  const result = {
    txHash: '0x01',
    blockHash: '0x02',
    blockNumber: 7,
    txIndex: 2,
    events: [transactionFeePaid('5Signer', 99n), extrinsicSuccess()],
    signer: '5Signer',
  };

  it('builds an envelope from the result and its fee event', () => {
    expect(envelopeOf('mintAsset', result, api)).toEqual({
      call: 'mintAsset',
      source: 'transaction',
      txHash: '0x01',
      blockHash: '0x02',
      blockNumber: 7,
      txIndex: 2,
      final: true,
      signer: '5Signer',
      fee: { payer: '5Signer', amount: '99', tip: '0' },
      protocolFee: null,
    });
    expect(
      envelopeOf('mintAsset', { ...result, signer: undefined }, api).signer,
    ).toBeNull();
  });

  it('matchAll: true, false, or null when any update is unmatched or none exists', () => {
    const env = envelopeOf('receiverClaim', result, api);
    const ok = update(event());
    const bad = update(event({ commitment: OTHER }));
    const open = update(null);
    expect(matchAll(recordOf(env, null, [ok, ok], null))).toBe(true);
    expect(matchAll(recordOf(env, null, [ok, bad], null))).toBe(false);
    expect(matchAll(recordOf(env, null, [ok, open], null))).toBeNull();
    expect(matchAll(recordOf(env, null, [], null))).toBeNull();
  });

  it('rebuilds a leg row, a mint and a registration from the indexer', () => {
    const leg = recordFromIndexerUpdate({
      kind: 'ReceiverClaim',
      blockNumber: 30,
      final: false,
      extrinsicHash: '0xee',
      leafIndex: '12',
      commitment: C,
      nullifier: N,
      legRef: LEG,
    });
    expect(leg.envelope).toMatchObject({
      call: 'receiverClaim',
      source: 'indexer',
      txHash: '0xee',
      blockNumber: 30,
      final: false,
      signer: null,
      fee: null,
    });
    expect(leg.updates[0]).toMatchObject({
      nullifier: N,
      proofCommitment: null,
      matches: null,
      event: { leafIndex: '12', commitment: C, nullifier: N },
    });

    const mint = recordFromIndexerUpdate({
      kind: 'AssetMinting',
      blockNumber: 3,
      final: true,
      leafIndex: '1',
      commitment: C,
      nullifier: N,
      legRef: null,
      account: '0x01',
      assetId: '4',
      amount: '500',
    });
    expect(mint.envelope.call).toBe('mintAsset');
    expect(mint.envelope.txHash).toBeNull();
    expect(mint.updates[0]).toMatchObject({
      publicAccount: '0x01',
      publicAssetId: '4',
      publicAmount: '500',
    });

    const registration = recordFromIndexerUpdate({
      kind: 'AccountAssetRegistration',
      blockNumber: 2,
      final: true,
      leafIndex: '0',
      commitment: C,
      nullifier: null,
      legRef: null,
    });
    expect(registration.envelope.call).toBe('registerAccountAssets');
    expect(registration.updates[0].nullifier).toBeNull();
    for (const r of [leg, mint, registration]) {
      expect(() => JSON.stringify(r)).not.toThrow();
    }
  });
});

describe('helpers', () => {
  it('reads the call of a tag', () => {
    expect(chainCallOfTag('confidentialAssets.receiverClaim')).toBe(
      'receiverClaim',
    );
    expect(chainCallOfTag('confidentialAssets.unknown')).toBeNull();
    expect(chainCallOfTag('balances.transfer')).toBeNull();
    expect(CHAIN_CALLS).toHaveLength(17);
  });
});
