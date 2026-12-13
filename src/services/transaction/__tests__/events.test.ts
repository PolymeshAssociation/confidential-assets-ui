import {
  accountStateUpdated,
  extrinsicSuccess,
  fakeApi,
  fakeRecord,
  instantAffirmationUpdated,
  protocolFeeCharged,
  senderAffirmationUpdated,
  stateUpdated,
  transactionFeePaid,
} from '@/test/fakeEvents';
import { describe, expect, it } from 'vitest';
import {
  feesPaid,
  findInstantAffirmationUpdates,
  instantUpdateOf,
  readAccountStateUpdates,
} from '../events';

const api = fakeApi();
const REF = '0x' + 'ab'.repeat(32);
const OTHER = '0x' + 'cd'.repeat(32);
const C = (n: number) => '0x' + n.toString(16).padStart(2, '0').repeat(32);
const N = (n: number) => '0x' + (n + 0x80).toString(16).repeat(32);

const update = (
  role: 'sender' | 'receiver',
  legId: number,
  leafIndex: bigint,
  n: number,
  settlementRef = REF,
) =>
  instantAffirmationUpdated({
    role,
    settlementRef,
    legId,
    leafIndex,
    commitment: C(n),
    nullifier: N(n),
  });

describe('findInstantAffirmationUpdates', () => {
  it('returns each instant affirmation of the settlement with its role and leg', () => {
    const events = [
      fakeRecord({
        section: 'confidentialAssets',
        method: 'SettlementCreated',
        data: {},
      }),
      update('receiver', 1, 13n, 4),
      update('sender', 0, 10n, 1),
      update('receiver', 0, 11n, 2),
      update('sender', 1, 12n, 3),
      extrinsicSuccess(),
    ];
    expect(findInstantAffirmationUpdates(events, api, REF)).toEqual([
      {
        role: 'receiver',
        legId: 1,
        leafIndex: 13n,
        commitment: C(4),
        nullifier: N(4),
      },
      {
        role: 'sender',
        legId: 0,
        leafIndex: 10n,
        commitment: C(1),
        nullifier: N(1),
      },
      {
        role: 'receiver',
        legId: 0,
        leafIndex: 11n,
        commitment: C(2),
        nullifier: N(2),
      },
      {
        role: 'sender',
        legId: 1,
        leafIndex: 12n,
        commitment: C(3),
        nullifier: N(3),
      },
    ]);
  });

  it('matches the settlement reference whatever its case', () => {
    const events = [
      update('sender', 0, 1n, 1, REF.toUpperCase().replace('0X', '0x')),
    ];
    expect(findInstantAffirmationUpdates(events, api, REF)).toHaveLength(1);
  });

  it('ignores updates of another settlement and of other kinds', () => {
    const events = [
      update('sender', 0, 5n, 1, OTHER),
      senderAffirmationUpdated(REF, 0, 6n, C(2)),
      accountStateUpdated(7n, C(3)),
      update('receiver', 0, 8n, 4),
    ];
    const found = findInstantAffirmationUpdates(events, api, REF);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      role: 'receiver',
      legId: 0,
      leafIndex: 8n,
    });
  });

  it("a party's update is the last one of its role and leg", () => {
    const events = [
      update('sender', 0, 5n, 1),
      update('receiver', 0, 6n, 2),
      update('sender', 0, 7n, 3),
    ];
    const found = findInstantAffirmationUpdates(events, api, REF);
    expect(instantUpdateOf(found, 'sender', 0)).toMatchObject({
      leafIndex: 7n,
      commitment: C(3),
    });
    expect(instantUpdateOf(found, 'receiver', 0)).toMatchObject({
      leafIndex: 6n,
    });
    expect(instantUpdateOf(found, 'receiver', 1)).toBeUndefined();
  });

  it('returns an empty list when there is none', () => {
    expect(
      findInstantAffirmationUpdates([extrinsicSuccess()], api, REF),
    ).toEqual([]);
    expect(findInstantAffirmationUpdates([], api, REF)).toEqual([]);
  });
});

describe('readAccountStateUpdates', () => {
  const LEG = { settlementId: REF, legId: 2 };
  const ACCOUNT = '0x' + '11'.repeat(32);
  const legKinds = [
    'SenderAffirmation',
    'ReceiverAffirmation',
    'SenderUpdateCounter',
    'ReceiverClaim',
    'SenderRevertAffirmation',
    'ReceiverRevertAffirmation',
    'InstantSenderAffirmation',
    'InstantReceiverAffirmation',
  ] as const;

  it('decodes a registration: account, asset and counter, no nullifier', () => {
    const [u] = readAccountStateUpdates(
      [
        stateUpdated({
          kind: 'AccountAssetRegistration',
          leafIndex: 4n,
          commitment: C(1),
          account: ACCOUNT,
          assetId: 7,
          counter: 0,
        }),
      ],
      api,
    );
    expect(u).toEqual({
      leafIndex: 4n,
      commitment: C(1),
      kind: 'AccountAssetRegistration',
      nullifier: null,
      legRef: null,
      account: ACCOUNT,
      assetId: '7',
      counter: 0,
    });
  });

  it('decodes a mint: account, asset, amount and nullifier', () => {
    const [u] = readAccountStateUpdates(
      [
        stateUpdated({
          kind: 'AssetMinting',
          leafIndex: 5n,
          commitment: C(2),
          nullifier: N(2),
          account: ACCOUNT,
          assetId: 7,
          amount: 1000n,
        }),
      ],
      api,
    );
    expect(u).toEqual({
      leafIndex: 5n,
      commitment: C(2),
      kind: 'AssetMinting',
      nullifier: N(2),
      legRef: null,
      account: ACCOUNT,
      assetId: '7',
      amount: '1000',
    });
  });

  it.each(legKinds)('decodes %s with its nullifier and leg', (kind) => {
    const [u] = readAccountStateUpdates(
      [
        stateUpdated({
          kind,
          leafIndex: 9n,
          commitment: C(3),
          nullifier: N(3),
          legRef: LEG,
        }),
      ],
      api,
    );
    expect(u).toEqual({
      leafIndex: 9n,
      commitment: C(3),
      kind,
      nullifier: N(3),
      legRef: LEG,
    });
  });

  it('keeps event order and skips other events', () => {
    const updates = readAccountStateUpdates(
      [
        extrinsicSuccess(),
        stateUpdated({
          kind: 'SenderAffirmation',
          leafIndex: 1n,
          commitment: C(1),
          nullifier: N(1),
          legRef: LEG,
        }),
        fakeRecord({ section: 'x', method: 'Y', data: {} }),
        stateUpdated({
          kind: 'ReceiverAffirmation',
          leafIndex: 2n,
          commitment: C(2),
          nullifier: N(2),
          legRef: LEG,
        }),
      ],
      api,
    );
    expect(updates.map((u) => u.leafIndex)).toEqual([1n, 2n]);
  });

  it('leaves out an action it cannot decode', () => {
    expect(
      readAccountStateUpdates([accountStateUpdated(1n, C(1))], api),
    ).toEqual([]);
  });
});

describe('feesPaid', () => {
  it('reads the transaction fee and a protocol fee', () => {
    expect(
      feesPaid(
        [
          extrinsicSuccess(),
          transactionFeePaid('5Grw', 1_234_567n, 0n),
          protocolFeeCharged('5Grw', 50n),
        ],
        api,
      ),
    ).toEqual({
      fee: { payer: '5Grw', amount: '1234567', tip: '0' },
      protocolFee: { payer: '5Grw', amount: '50' },
    });
  });

  it('gives nulls without the events', () => {
    expect(feesPaid([extrinsicSuccess()], api)).toEqual({
      fee: null,
      protocolFee: null,
    });
  });

  it('gives nulls on a chain without the pallets', () => {
    const bare = {
      events: {
        ...api.events,
        transactionPayment: undefined,
        protocolFee: undefined,
      },
    } as unknown as typeof api;
    expect(feesPaid([transactionFeePaid('5Grw', 1n)], bare)).toEqual({
      fee: null,
      protocolFee: null,
    });
  });
});
