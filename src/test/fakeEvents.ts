/**
 * Fake Polkadot.js event records and API, for unit tests of event-reading code. The fake API's
 * `events.<section>.<method>.is(event)` matches on `event.section` and `event.method`, as the
 * real one does on the event's index.
 */

import type { ApiPromise } from '@polkadot/api';
import type { EventRecord } from '@polkadot/types/interfaces';

export interface FakeEvent {
  section: string;
  method: string;
  data: Record<string, unknown>;
}

export function fakeRecord(event: FakeEvent): EventRecord {
  return { event } as unknown as EventRecord;
}

export function accountStateUpdated(
  leafIndex: bigint,
  commitment: string,
): EventRecord {
  return fakeRecord({
    section: 'confidentialAssets',
    method: 'AccountStateUpdated',
    data: {
      leafIndex: { toBigInt: () => leafIndex },
      accountCommitment: { toHex: () => commitment },
      updateAction: {},
    },
  });
}

/** An `AccountStateUpdated` of an instant settlement's sender or receiver affirmation. */
export function instantAffirmationUpdated(params: {
  role: 'sender' | 'receiver';
  settlementRef: string;
  legId: number;
  leafIndex: bigint;
  commitment: string;
  nullifier: string;
}): EventRecord {
  const inner = {
    nullifier: { toHex: () => params.nullifier },
    legRef: {
      settlement: { toHex: () => params.settlementRef },
      legId: { toNumber: () => params.legId },
    },
  };
  const sender = params.role === 'sender';
  return fakeRecord({
    section: 'confidentialAssets',
    method: 'AccountStateUpdated',
    data: {
      leafIndex: { toBigInt: () => params.leafIndex },
      accountCommitment: { toHex: () => params.commitment },
      updateAction: {
        type: sender
          ? 'InstantSenderAffirmation'
          : 'InstantReceiverAffirmation',
        isInstantSenderAffirmation: sender,
        isInstantReceiverAffirmation: !sender,
        ...(sender
          ? { asInstantSenderAffirmation: inner }
          : { asInstantReceiverAffirmation: inner }),
      },
    },
  });
}

/** An `AccountStateUpdated` of an ordinary (non-instant) leg affirmation. */
export function senderAffirmationUpdated(
  settlementRef: string,
  legId: number,
  leafIndex: bigint,
  commitment: string,
): EventRecord {
  return fakeRecord({
    section: 'confidentialAssets',
    method: 'AccountStateUpdated',
    data: {
      leafIndex: { toBigInt: () => leafIndex },
      accountCommitment: { toHex: () => commitment },
      updateAction: {
        isSenderAffirmation: true,
        asSenderAffirmation: {
          nullifier: { toHex: () => '0x' + '00'.repeat(32) },
          legRef: {
            settlement: { toHex: () => settlementRef },
            legId: { toNumber: () => legId },
          },
        },
      },
    },
  });
}

/** The deprecated event v8.2.1 still emits before `AccountStateUpdated`. */
export function accountStateLeafInserted(leafIndex: bigint): EventRecord {
  return fakeRecord({
    section: 'confidentialAssets',
    method: 'AccountStateLeafInserted',
    data: { leafIndex: { toBigInt: () => leafIndex } },
  });
}

export function extrinsicSuccess(): EventRecord {
  return fakeRecord({
    section: 'system',
    method: 'ExtrinsicSuccess',
    data: {},
  });
}

export function extrinsicFailed(name = 'InvalidProof'): EventRecord {
  return fakeRecord({
    section: 'system',
    method: 'ExtrinsicFailed',
    data: {
      dispatchError: {
        isModule: true,
        asModule: { name },
      },
    },
  });
}

const matcher = (section: string, method: string) => ({
  is: (event: FakeEvent) =>
    event.section === section && event.method === method,
});

/** A fake ApiPromise with just what the outcome code reads. */
export function fakeApi(): ApiPromise {
  return {
    events: {
      system: {
        ExtrinsicSuccess: matcher('system', 'ExtrinsicSuccess'),
        ExtrinsicFailed: matcher('system', 'ExtrinsicFailed'),
      },
      confidentialAssets: {
        AccountStateUpdated: matcher(
          'confidentialAssets',
          'AccountStateUpdated',
        ),
        AccountStateLeafInserted: matcher(
          'confidentialAssets',
          'AccountStateLeafInserted',
        ),
      },
      transactionPayment: {
        TransactionFeePaid: matcher('transactionPayment', 'TransactionFeePaid'),
      },
      protocolFee: {
        FeeCharged: matcher('protocolFee', 'FeeCharged'),
      },
    },
    registry: {
      findMetaError: (mod: { name: string }) => ({
        section: 'confidentialAssets',
        name: mod.name,
        docs: ['Doc text.'],
      }),
    },
  } as unknown as ApiPromise;
}

/** The fields of any `AccountStateUpdated` action, for `stateUpdated`. */
export interface FakeStateUpdate {
  kind: string;
  leafIndex: bigint;
  commitment: string;
  nullifier?: string;
  legRef?: { settlementId: string; legId: number };
  account?: string;
  assetId?: number;
  amount?: bigint;
  counter?: number;
}

/** An `AccountStateUpdated` of any kind, with its action decoded as polkadot.js gives it. */
export function stateUpdated(u: FakeStateUpdate): EventRecord {
  const inner: Record<string, unknown> = {};
  if (u.nullifier !== undefined) {
    inner.nullifier = { toHex: () => u.nullifier };
  }
  if (u.legRef) {
    const { settlementId, legId } = u.legRef;
    inner.legRef = {
      settlement: { toHex: () => settlementId },
      legId: { toNumber: () => legId },
    };
  }
  if (u.account !== undefined) inner.account = { toHex: () => u.account };
  if (u.assetId !== undefined) {
    inner.assetId = { toString: () => String(u.assetId) };
  }
  if (u.amount !== undefined) {
    inner.amount = { toString: () => String(u.amount) };
  }
  if (u.counter !== undefined) {
    inner.counter = { toNumber: () => u.counter };
  }
  return fakeRecord({
    section: 'confidentialAssets',
    method: 'AccountStateUpdated',
    data: {
      leafIndex: { toBigInt: () => u.leafIndex },
      accountCommitment: { toHex: () => u.commitment },
      updateAction: {
        type: u.kind,
        [`is${u.kind}`]: true,
        [`as${u.kind}`]: inner,
      },
    },
  });
}

/** `transactionPayment.TransactionFeePaid(who, actualFee, tip)`. */
export function transactionFeePaid(
  who: string,
  actualFee: bigint,
  tip = 0n,
): EventRecord {
  const data = [
    { toString: () => who },
    { toString: () => String(actualFee) },
    { toString: () => String(tip) },
  ];
  return fakeRecord({
    section: 'transactionPayment',
    method: 'TransactionFeePaid',
    data: data as unknown as Record<string, unknown>,
  });
}

/** `protocolFee.FeeCharged(account, amount)`. */
export function protocolFeeCharged(who: string, amount: bigint): EventRecord {
  const data = [{ toString: () => who }, { toString: () => String(amount) }];
  return fakeRecord({
    section: 'protocolFee',
    method: 'FeeCharged',
    data: data as unknown as Record<string, unknown>,
  });
}
