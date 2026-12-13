import { describe, expect, it } from 'vitest';
import type { PlanInput, PlanLeg, PlanState } from '../instantSettlementPlan';
import { planInstantSettlement } from '../instantSettlementPlan';

const key = (n: number) => '0x' + n.toString(16).padStart(2, '0').repeat(32);
const A = key(1);
const B = key(2);
const C = key(3);
const M = key(4);
const SIGNER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

const LOCAL = [
  { name: 'Alice', accountPublicKey: A },
  { name: 'Bob', accountPublicKey: B },
  { name: 'Carol', accountPublicKey: C },
  { name: 'Mediator', accountPublicKey: M },
];

const OK: PlanState = {
  status: 'ok',
  balance: 100n,
  hasLeaf: true,
  locked: false,
};

const leg = (over: Partial<PlanLeg> = {}): PlanLeg => ({
  assetId: '1',
  amount: 10n,
  senderAccountKey: A,
  receiverAccountKey: B,
  mediatorAccountKeys: [M],
  ...over,
});

const input = (over: Partial<PlanInput> = {}): PlanInput => ({
  legs: [leg()],
  localKeys: LOCAL,
  stateOf: () => OK,
  signerAddress: SIGNER,
  ...over,
});

const reasons = (over: Partial<PlanInput>) => {
  const r = planInstantSettlement(input(over));
  return r.ok ? [] : r.blockers.map((b) => b.reason);
};

describe('planInstantSettlement', () => {
  it('a one-leg transfer between local keys with a local mediator is eligible', () => {
    const r = planInstantSettlement(input());
    expect(r).toEqual({
      ok: true,
      plan: {
        keys: [
          {
            accountPublicKey: A,
            name: 'Alice',
            states: [{ legId: 0, role: 'sender', assetId: '1' }],
            mediates: [],
          },
          {
            accountPublicKey: B,
            name: 'Bob',
            states: [{ legId: 0, role: 'receiver', assetId: '1' }],
            mediates: [],
          },
          { accountPublicKey: M, name: 'Mediator', states: [], mediates: [0] },
        ],
      },
    });
  });

  it('E1: needs a signing account', () => {
    expect(reasons({ signerAddress: null })).toEqual(['noSigner']);
    expect(reasons({ signerAddress: '' })).toEqual(['noSigner']);
  });

  it('E2: every sender, receiver and mediator key must be stored here', () => {
    const local = LOCAL.filter((k) => k.accountPublicKey !== M);
    const r = planInstantSettlement(input({ localKeys: local }));
    expect(r).toEqual({
      ok: false,
      blockers: [
        {
          reason: 'keyNotLocal',
          legId: 0,
          role: 'mediator',
          accountPublicKey: M,
        },
      ],
      nearMiss: true,
    });
    expect(
      reasons({ localKeys: LOCAL.filter((k) => k.accountPublicKey !== B) }),
    ).toEqual(['keyNotLocal']);
  });

  it('E2: mediators not loaded yet block, as mediatorsUnknown', () => {
    expect(
      reasons({ legs: [leg({ mediatorAccountKeys: undefined })] }),
    ).toEqual(['mediatorsUnknown']);
  });

  it('E3: each party state must be ok, have a leaf, and be free', () => {
    const cases: [PlanState | undefined, string][] = [
      [undefined, 'missing'],
      [{ ...OK, status: 'pendingUnknown' }, 'pendingUnknown'],
      [{ ...OK, status: 'stale' }, 'stale'],
      [{ ...OK, locked: true }, 'locked'],
      [{ ...OK, hasLeaf: false }, 'noLeaf'],
    ];
    for (const [state, status] of cases) {
      const r = planInstantSettlement(
        input({ stateOf: (acc) => (acc === B ? state : OK) }),
      );
      expect(r, status).toMatchObject({
        ok: false,
        nearMiss: true,
        blockers: [
          {
            reason: 'stateNotUsable',
            role: 'receiver',
            status,
            accountPublicKey: B,
          },
        ],
      });
    }
  });

  it('E3 and E5 are skipped without stateOf (the service)', () => {
    expect(planInstantSettlement(input({ stateOf: undefined })).ok).toBe(true);
  });

  it('E4: a self-transfer leg is stateUsedTwice', () => {
    const r = planInstantSettlement(
      input({ legs: [leg({ receiverAccountKey: A })] }),
    );
    expect(r).toMatchObject({
      ok: false,
      nearMiss: true,
      blockers: [
        {
          reason: 'stateUsedTwice',
          accountPublicKey: A,
          assetId: '1',
          legIds: [0, 0],
        },
      ],
    });
  });

  it('E4: A→B and B→C of one asset is stateUsedTwice', () => {
    const r = planInstantSettlement(
      input({
        legs: [leg(), leg({ senderAccountKey: B, receiverAccountKey: C })],
      }),
    );
    expect(r).toMatchObject({
      ok: false,
      blockers: [
        { reason: 'stateUsedTwice', accountPublicKey: B, legIds: [0, 1] },
      ],
    });
  });

  it('E4: A→B and A→C of one asset is stateUsedTwice', () => {
    expect(reasons({ legs: [leg(), leg({ receiverAccountKey: C })] })).toEqual([
      'stateUsedTwice',
    ]);
  });

  it('two legs of two assets between the same two accounts are eligible', () => {
    const r = planInstantSettlement(
      input({
        legs: [
          leg(),
          leg({ assetId: '2', senderAccountKey: B, receiverAccountKey: A }),
        ],
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.keys.map((k) => k.name)).toEqual([
      'Alice',
      'Bob',
      'Mediator',
    ]);
    expect(r.plan.keys[0].states).toEqual([
      { legId: 0, role: 'sender', assetId: '1' },
      { legId: 1, role: 'receiver', assetId: '2' },
    ]);
    expect(r.plan.keys[2].mediates).toEqual([0, 1]);
  });

  it('E5: a sender whose balance is below the amount; 0 is a valid amount', () => {
    const low: PlanState = { ...OK, balance: 5n };
    expect(reasons({ stateOf: (acc) => (acc === A ? low : OK) })).toEqual([
      'insufficientBalance',
    ]);
    // A receiver's balance does not matter.
    expect(reasons({ stateOf: (acc) => (acc === B ? low : OK) })).toEqual([]);
    const empty: PlanState = { ...OK, balance: 0n };
    expect(
      planInstantSettlement(
        input({ legs: [leg({ amount: 0n })], stateOf: () => empty }),
      ).ok,
    ).toBe(true);
  });

  it('E6: a frozen asset, or more legs than the chain allows', () => {
    expect(reasons({ legs: [leg({ frozen: true })] })).toEqual(['assetFrozen']);
    expect(
      reasons({
        legs: [leg(), leg({ assetId: '2' })],
        maxLegs: 1,
      }),
    ).toEqual(['tooManyLegs']);
  });

  it('lists blockers in the order E1, E2, E3, E4, E5, E6', () => {
    const r = planInstantSettlement(
      input({
        signerAddress: null,
        legs: [
          leg({ frozen: true, mediatorAccountKeys: [key(9)] }),
          leg({ receiverAccountKey: C }),
        ],
        stateOf: (acc) => (acc === C ? undefined : { ...OK, balance: 1n }),
      }),
    );
    expect(r.ok ? [] : r.blockers.map((b) => b.reason)).toEqual([
      'noSigner',
      'keyNotLocal',
      'stateNotUsable',
      'stateUsedTwice',
      'insufficientBalance',
      'insufficientBalance',
      'assetFrozen',
    ]);
  });

  it('a mediator that is also the receiver is one key with a state and a mediation', () => {
    const r = planInstantSettlement(
      input({ legs: [leg({ mediatorAccountKeys: [B] })] }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.keys).toHaveLength(2);
    expect(r.plan.keys[1]).toEqual({
      accountPublicKey: B,
      name: 'Bob',
      states: [{ legId: 0, role: 'receiver', assetId: '1' }],
      mediates: [0],
    });
  });

  it('nearMiss only when every sender and receiver key is local', () => {
    const noReceiver = planInstantSettlement(
      input({
        localKeys: LOCAL.filter((k) => k.accountPublicKey !== B),
        signerAddress: null,
      }),
    );
    expect(noReceiver).toMatchObject({ ok: false, nearMiss: false });
    const noSigner = planInstantSettlement(input({ signerAddress: null }));
    expect(noSigner).toMatchObject({ ok: false, nearMiss: true });
  });

  it('keys differing only in case or 0x are the same key', () => {
    const upper = A.slice(2).toUpperCase();
    const r = planInstantSettlement(
      input({
        legs: [
          leg({
            senderAccountKey: upper,
            mediatorAccountKeys: [M.toUpperCase().replace('0X', '0x')],
          }),
        ],
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.keys[0]).toMatchObject({
      accountPublicKey: A,
      name: 'Alice',
    });
    const twice = planInstantSettlement(
      input({
        legs: [leg({ senderAccountKey: upper, receiverAccountKey: A })],
      }),
    );
    expect(twice.ok ? [] : twice.blockers.map((b) => b.reason)).toEqual([
      'stateUsedTwice',
    ]);
  });

  it('the plan lists keys in order of first appearance', () => {
    const r = planInstantSettlement(
      input({
        legs: [
          leg({
            senderAccountKey: C,
            receiverAccountKey: A,
            mediatorAccountKeys: [M],
          }),
          leg({
            assetId: '2',
            senderAccountKey: B,
            receiverAccountKey: C,
            mediatorAccountKeys: [A],
          }),
        ],
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.keys.map((k) => k.name)).toEqual([
      'Carol',
      'Alice',
      'Mediator',
      'Bob',
    ]);
  });

  it('no legs is not eligible and not a near miss', () => {
    expect(planInstantSettlement(input({ legs: [] }))).toEqual({
      ok: false,
      blockers: [{ reason: 'noLegs' }],
      nearMiss: false,
    });
  });
});
