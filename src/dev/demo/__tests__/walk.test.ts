import type { ApiPromise } from '@polkadot/api';
import { describe, expect, it } from 'vitest';
import type { DemoRecord } from '../demoRecord';
import { emptyRecord } from '../demoRecord';
import type { WalkFacts, WalkStopCode } from '../walk';
import {
  WalkStopped,
  resumeStep,
  runWalkStep,
  startAnotherTransfer,
  walkActionFor,
  walkPosition,
  walkStepDone,
} from '../walk';
import { SETTLEMENT, fakeApi, fakeEnv, walked } from './fakeChain';

const facts = (over: Partial<WalkFacts> = {}): WalkFacts => ({
  settlement: 'Pending',
  sender: 'Pending',
  receiver: 'Pending',
  mediator: 'Pending',
  ...over,
});

describe('walkActionFor', () => {
  it('creates the transfer only when there is none', () => {
    expect(walkActionFor('W1', null)).toEqual([{ kind: 'create' }]);
    expect(walkActionFor('W1', facts())).toEqual([]);
  });

  it('affirms each side only while it is pending', () => {
    expect(walkActionFor('W4', facts())).toEqual([{ kind: 'affirm-sender' }]);
    expect(walkActionFor('W4', facts({ sender: 'Affirmed' }))).toEqual([]);
    expect(walkActionFor('W5', facts({ sender: 'Affirmed' }))).toEqual([
      { kind: 'affirm-receiver' },
    ]);
    expect(walkActionFor('W5', facts({ receiver: 'Affirmed' }))).toEqual([]);
    expect(walkActionFor('W6', facts())).toEqual([{ kind: 'accept-mediator' }]);
    expect(walkActionFor('W6', facts({ mediator: 'Affirmed' }))).toEqual([]);
  });

  it('sends nothing for a settlement that is no longer pending', () => {
    for (const step of ['W4', 'W5', 'W6'] as const) {
      expect(walkActionFor(step, facts({ settlement: 'Executed' }))).toEqual(
        [],
      );
      expect(walkActionFor(step, facts({ settlement: 'Rejected' }))).toEqual(
        [],
      );
    }
  });

  it('claims and updates the counter once executed, each only if not yet done', () => {
    const executed = facts({
      settlement: 'Executed',
      sender: 'Affirmed',
      receiver: 'Affirmed',
      mediator: 'Affirmed',
    });
    expect(walkActionFor('W7', executed)).toEqual([
      { kind: 'claim' },
      { kind: 'update-counter' },
    ]);
    expect(walkActionFor('W7', { ...executed, receiver: 'Finalized' })).toEqual(
      [{ kind: 'update-counter' }],
    );
    expect(walkActionFor('W7', facts({ settlement: 'Pending' }))).toEqual([]);
  });

  it('sends nothing once the chain has finalized the transfer', () => {
    const finalized = facts({
      settlement: 'Finalized',
      sender: undefined,
      receiver: undefined,
      mediator: undefined,
    });
    for (const step of ['W1', 'W4', 'W5', 'W6', 'W7'] as const) {
      expect(walkActionFor(step, finalized)).toEqual([]);
    }
  });
});

describe('resumeStep', () => {
  it('picks the walk up where the chain shows it', () => {
    expect(resumeStep(facts({ settlement: undefined }))).toBe('W1');
    expect(resumeStep(facts())).toBe('W2');
    expect(resumeStep(facts({ sender: 'Affirmed' }))).toBe('W5');
    expect(
      resumeStep(facts({ sender: 'Affirmed', receiver: 'Affirmed' })),
    ).toBe('W6');
    expect(resumeStep(facts({ settlement: 'Executed' }))).toBe('W7');
    expect(resumeStep(facts({ settlement: 'Finalized' }))).toBe('W8');
  });
});

describe('walkStepDone', () => {
  it('is not done when the chain has no such transfer', () => {
    for (const step of ['W1', 'W4', 'W5', 'W6', 'W7'] as const) {
      expect(walkStepDone(step, null)).toBe(false);
      expect(walkStepDone(step, facts({ settlement: undefined }))).toBe(false);
    }
  });

  it('is done when the chain shows the side affirmed, or the transfer past it', () => {
    expect(walkStepDone('W1', facts())).toBe(true);
    expect(walkStepDone('W4', facts())).toBe(false);
    expect(walkStepDone('W4', facts({ sender: 'Affirmed' }))).toBe(true);
    expect(walkStepDone('W5', facts({ receiver: 'Affirmed' }))).toBe(true);
    expect(walkStepDone('W6', facts({ mediator: 'Affirmed' }))).toBe(true);
    const executed = facts({ settlement: 'Executed', mediator: undefined });
    for (const step of ['W4', 'W5', 'W6'] as const) {
      expect(walkStepDone(step, executed)).toBe(true);
    }
    expect(walkStepDone('W7', executed)).toBe(false);
    expect(walkStepDone('W7', facts({ settlement: 'Finalized' }))).toBe(true);
  });

  it('is not done for a rejected transfer', () => {
    const rejected = facts({ settlement: 'Rejected' });
    for (const step of ['W4', 'W5', 'W6', 'W7'] as const) {
      expect(walkStepDone(step, rejected)).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// The walk against a fake chain: only paths that send nothing (a send would need real proofs).
// ---------------------------------------------------------------------------------------------

async function stopCode(p: Promise<unknown>): Promise<WalkStopCode | null> {
  try {
    await p;
    return null;
  } catch (e) {
    expect(e).toBeInstanceOf(WalkStopped);
    return (e as WalkStopped).code;
  }
}

describe('runWalkStep against a reset chain', () => {
  it('stops every step with ChainReset and sends nothing when the anchor block changed', async () => {
    const api = fakeApi({ hashAt7: '0xbb', state: facts() });
    for (const step of ['W1', 'W4', 'W5', 'W6', 'W7'] as const) {
      const { env, sends } = fakeEnv(api, walked());
      expect(await stopCode(runWalkStep(env, step))).toBe('ChainReset');
      expect(sends).toEqual([]);
    }
  });

  it('stops with ChainReset when the chain is shorter than the anchor', async () => {
    const { env, sends } = fakeEnv(fakeApi({ best: 3 }), walked());
    expect(await stopCode(runWalkStep(env, 'W1'))).toBe('ChainReset');
    expect(sends).toEqual([]);
  });

  it('keeps the record and sends nothing when "Run another transfer" meets a reset chain', async () => {
    const { env, sends, record } = fakeEnv(
      fakeApi({ hashAt7: '0xbb' }),
      walked(),
    );
    expect(await stopCode(startAnotherTransfer(env))).toBe('ChainReset');
    expect(record()?.settlementId).toBe(SETTLEMENT);
    expect(sends).toEqual([]);
  });
});

describe('runWalkStep on the same chain', () => {
  it('stops with TransferMissing when the chain has no recorded transfer', async () => {
    const { env, sends } = fakeEnv(fakeApi({}), walked());
    for (const step of ['W1', 'W4', 'W7'] as const) {
      expect(await stopCode(runWalkStep(env, step))).toBe('TransferMissing');
    }
    expect(sends).toEqual([]);
  });

  it('does not count a step as done when it did nothing and the chain does not show it', async () => {
    const rejected = facts({ settlement: 'Rejected' });
    const { env, sends } = fakeEnv(fakeApi({ state: rejected }), walked());
    for (const step of ['W4', 'W5', 'W6', 'W7'] as const) {
      expect(await stopCode(runWalkStep(env, step))).toBe('StepNotDone');
    }
    expect(sends).toEqual([]);
  });

  it('counts a step the chain already shows done, sending nothing', async () => {
    const state = facts({ sender: 'Affirmed' });
    const { env, sends } = fakeEnv(fakeApi({ state }), walked());
    expect(await runWalkStep(env, 'W1')).toBe(0);
    expect(await runWalkStep(env, 'W4')).toBe(0);
    expect(sends).toEqual([]);
  });
});

describe('walkPosition', () => {
  const env = (api: ApiPromise, record: DemoRecord | null) => ({
    api,
    loadRecord: () => record,
  });

  it('says reset when the anchor block changed', async () => {
    expect(
      await walkPosition(env(fakeApi({ hashAt7: '0xbb' }), walked())),
    ).toBe('reset');
  });

  it('resumes from the recorded transfer on the same chain', async () => {
    const state = facts({ settlement: 'Finalized' });
    expect(await walkPosition(env(fakeApi({ state }), walked()))).toBe('W8');
  });

  it('has nothing to say without a record, an asset, or a transfer on chain', async () => {
    const api = fakeApi({});
    expect(await walkPosition(env(api, null))).toBeNull();
    expect(await walkPosition(env(api, emptyRecord()))).toBeNull();
    expect(
      await walkPosition(env(api, walked({ settlementId: null }))),
    ).toBeNull();
    expect(await walkPosition(env(api, walked()))).toBeNull();
  });
});
