import { stubLocalStorage } from '@/test/memoryStorage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DemoHost } from '../demoController';
import { registerDemoHost, syncWithChain, walkAction } from '../demoController';
import { DEMO_COPY, WALK_STOP_SENTENCES } from '../demoCopy';
import { demoStore } from '../demoStore';
import type { WalkFacts } from '../walk';
import { fakeApi, fakeEnv, walked } from './fakeChain';

const pending: WalkFacts = {
  settlement: 'Pending',
  sender: 'Pending',
  receiver: 'Pending',
  mediator: 'Pending',
};

/** Registers a host over the fake chain; returns what it saw. */
function host(api: ReturnType<typeof fakeApi>) {
  const fake = fakeEnv(api, walked());
  const opened: string[] = [];
  const h: DemoHost = {
    env: () => Promise.resolve(fake.env),
    selectAndUnlock: () => Promise.resolve(),
    openObserver: (view) => void opened.push(view),
    refresh: () => {},
    reset: () => Promise.resolve(),
    chain: () => fake.env,
  };
  registerDemoHost(h);
  return { ...fake, opened };
}

beforeEach(() => {
  stubLocalStorage();
  vi.stubGlobal('navigator', {}); // No Web Locks: the localStorage flag.
  demoStore.reset();
});

afterEach(() => {
  registerDemoHost(null);
  vi.unstubAllGlobals();
});

describe('a walk step on a reset chain', () => {
  it('starts over and ticks nothing, sending nothing', async () => {
    const { sends, resets } = host(
      fakeApi({ hashAt7: '0xbb', state: pending }),
    );
    demoStore.update({ walkStep: 'W4', walkDone: ['W1', 'W2', 'W3'] });
    await walkAction('W4');
    const s = demoStore.get();
    expect(resets).toHaveLength(1);
    expect(s.notice).toBe(DEMO_COPY.chainReset);
    expect(s.walkStep).toBe('W1');
    expect(s.walkDone).toEqual([]);
    expect(s.error).toBeNull();
    expect(sends).toEqual([]);
  });
});

describe('a walk step the chain does not show done', () => {
  it('stays on the step and says why', async () => {
    host(fakeApi({ state: { ...pending, settlement: 'Rejected' } }));
    demoStore.update({ walkStep: 'W5', walkDone: ['W1', 'W2', 'W3', 'W4'] });
    await walkAction('W5');
    const s = demoStore.get();
    expect(s.walkStep).toBe('W5');
    expect(s.walkDone).not.toContain('W5');
    expect(s.error).toEqual({
      step: 'W5',
      message: WALK_STOP_SENTENCES.StepNotDone,
      code: 'StepNotDone',
    });
  });

  it('advances when the chain already shows it done', async () => {
    host(fakeApi({ state: { ...pending, sender: 'Affirmed' } }));
    demoStore.update({ walkStep: 'W4', walkDone: ['W1', 'W2', 'W3'] });
    await walkAction('W4');
    expect(demoStore.get().walkStep).toBe('W5');
    expect(demoStore.get().error).toBeNull();
  });
});

describe('syncWithChain', () => {
  it('drops a record from an earlier chain and starts over', async () => {
    const { resets, record } = host(fakeApi({ hashAt7: '0xbb' }));
    demoStore.update({ walkStep: 'W8', walkDone: ['W1', 'W2', 'W3'] });
    await syncWithChain();
    expect(resets).toHaveLength(1);
    expect(record()).toBeNull();
    expect(demoStore.get().walkStep).toBe('W1');
    expect(demoStore.get().notice).toBe(DEMO_COPY.chainReset);
  });

  it('picks a fresh walk up from the recorded transfer', async () => {
    const { resets } = host(
      fakeApi({ state: { ...pending, sender: 'Affirmed' } }),
    );
    await syncWithChain();
    expect(resets).toEqual([]);
    expect(demoStore.get().walkStep).toBe('W5');
    expect(demoStore.get().walkDone).toEqual(['W1', 'W2', 'W3', 'W4']);
  });

  it('leaves a walk under way alone on the same chain', async () => {
    host(fakeApi({ state: { ...pending, sender: 'Affirmed' } }));
    demoStore.update({ walkStep: 'W3', walkDone: ['W1', 'W2'] });
    await syncWithChain();
    expect(demoStore.get().walkStep).toBe('W3');
  });
});
