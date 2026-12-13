/**
 * The guided demo's actions, as the walkthrough and the dock call them. `DemoRoot` (mounted
 * once, inside the app's providers) builds the environment and registers it here; the actions
 * report progress through `demoStore`. Each run holds the run lock (`runLock.ts`).
 */

import type { DemoRole } from '../devSigner';
import { DEMO_ACTORS, DEMO_KEY_PASSWORD } from './actors';
import {
  DEMO_COPY,
  STOP_SENTENCES,
  WALK_STOP_SENTENCES,
  roleLineText,
} from './demoCopy';
import { demoError, demoStore, markSetup } from './demoStore';
import type { SetupStep } from './plan';
import { SETUP_STEPS, roleLines } from './plan';
import { DemoBusyError, withRunLock } from './runLock';
import type { DemoEnv, RunnerEvent } from './runner';
import { DemoStopped, runSetup } from './runner';
import type { WalkStep } from './walk';
import {
  WALK_STEPS,
  WalkStopped,
  isSendStep,
  runWalkStep,
  startAnotherTransfer,
  walkPosition,
} from './walk';

export interface DemoHost {
  /** A new environment for one run (the signer re-checks the gate on every signature). */
  env(onEvent: (event: RunnerEvent) => void): Promise<DemoEnv>;
  /** Selects `role`'s key and keeps it unlocked, for a key-mode look. */
  selectAndUnlock(publicKey: string, password: string): Promise<void>;
  /** Opens the observer page on the walked transfer. */
  openObserver(view: 'public' | 'key'): void;
  /** Refreshes the app's lists after a transaction. */
  refresh(): void;
  /** "Reset the demo": local data and keys. */
  reset(): Promise<void>;
  /** Reads only, with no signer: the chain, the record, and the local reset. */
  chain(): Pick<DemoEnv, 'api' | 'loadRecord' | 'resetLocal'>;
}

let host: DemoHost | null = null;

export function registerDemoHost(h: DemoHost | null) {
  host = h;
}

function needHost(): DemoHost {
  if (!host) throw new Error('The guided demo is not mounted.');
  return host;
}

/** Records setup progress from the runner's events. */
function onSetupEvent(event: RunnerEvent) {
  switch (event.kind) {
    case 'read': {
      const { noneAtAll, lines } = roleLines(event.facts);
      demoStore.update({
        setupLines: noneAtAll ? [DEMO_COPY.noRoles] : lines.map(roleLineText),
      });
      return;
    }
    case 'planned': {
      const planned = new Set<SetupStep>();
      for (const a of event.actions) {
        if (a.kind !== 'reset-local') planned.add(a.step);
      }
      demoStore.update((s) => {
        const setup = { ...s.setup };
        for (const step of SETUP_STEPS) {
          if (planned.has(step)) {
            if (setup[step] !== 'running') setup[step] = 'pending';
          } else if (setup[step] !== 'done') {
            setup[step] = 'skipped';
          }
        }
        return { setup };
      });
      return;
    }
    case 'start':
      markSetup(event.action, 'running');
      return;
    case 'done':
      markSetup(event.action, 'done');
      needHost().refresh();
      return;
    case 'reset':
      demoStore.update({
        notice: DEMO_COPY.chainReset,
        setup: {},
        walkStep: 'W1',
        walkDone: [],
      });
      return;
  }
}

/** The record belongs to an earlier chain: forget it and start over, as setup does. */
function chainWasReset(resetLocal: () => void) {
  resetLocal();
  demoStore.update({
    notice: DEMO_COPY.chainReset,
    error: null,
    setup: {},
    walkStep: 'W1',
    walkDone: [],
  });
}

/** Runs `run`; a walk stop is shown as the step's error, a chain reset starts over. */
async function walkRun(
  step: string,
  run: (env: DemoEnv) => Promise<void>,
): Promise<void> {
  const env = await needHost().env(() => {});
  try {
    await run(env);
  } catch (error) {
    if (!(error instanceof WalkStopped)) throw error;
    if (error.code === 'ChainReset') {
      chainWasReset(env.resetLocal);
      return;
    }
    demoStore.update({
      error: {
        step,
        message: WALK_STOP_SENTENCES[error.code],
        code: error.code,
      },
    });
  }
}

/**
 * When the demo's host is registered (a page load, another chain): checks the record against
 * the chain. A record from an earlier chain is dropped; a walk position lost with the tab's
 * session is picked up again from the recorded transfer's state. Reads only.
 */
export async function syncWithChain(): Promise<void> {
  const h = host;
  if (!h) return;
  const chain = h.chain();
  let at: Awaited<ReturnType<typeof walkPosition>>;
  try {
    at = await walkPosition(chain);
  } catch {
    return; // A read failed: the next step's own check still runs.
  }
  if (host !== h || at === null) return;
  if (at === 'reset') {
    await withRunLock(async () => chainWasReset(chain.resetLocal)).catch(
      () => {}, // Another tab is running: it meets the reset itself.
    );
    return;
  }
  const s = demoStore.get();
  if (s.walkStep === 'W1' && s.walkDone.length === 0) {
    demoStore.update({
      walkStep: at,
      walkDone: WALK_STEPS.slice(0, WALK_STEPS.indexOf(at)),
    });
  }
}

async function guarded(step: string, run: () => Promise<void>) {
  if (demoStore.get().running) return;
  demoStore.update({
    running: true,
    error: null,
    otherTab: false,
    active: true,
  });
  try {
    await withRunLock(run);
  } catch (error) {
    if (error instanceof DemoBusyError) {
      demoStore.update({ otherTab: true });
    } else if (error instanceof DemoStopped) {
      demoStore.update((s) => ({
        setup: { ...s.setup, [error.action.step]: 'failed' },
        error: {
          step: error.action.step,
          message: STOP_SENTENCES[error.action.reason],
          code: error.code,
        },
      }));
    } else {
      demoStore.update((s) => {
        const setup = { ...s.setup };
        for (const k of SETUP_STEPS)
          if (setup[k] === 'running') setup[k] = 'failed';
        return { setup, error: demoError(step, error) };
      });
    }
  } finally {
    demoStore.update({ running: false });
  }
}

/** Part 1: "Set the stage". */
export function setStage(): Promise<void> {
  return guarded('setup', async () => {
    const env = await needHost().env(onSetupEvent);
    await runSetup(env);
  });
}

function advance(step: WalkStep) {
  const next = WALK_STEPS[WALK_STEPS.indexOf(step) + 1] ?? step;
  demoStore.update((s) => ({
    walkDone: s.walkDone.includes(step) ? s.walkDone : [...s.walkDone, step],
    walkStep: next,
  }));
}

/** Who a walk step's look is as, when it looks with a key. */
export const LOOK_AS: Partial<Record<WalkStep, DemoRole>> = {
  W3: 'auditor',
  W5: 'investorB',
  W6: 'mediator',
};

/** A key-mode look at the transfer as `role`. */
export function lookAs(role: DemoRole): Promise<void> {
  return guarded(`look:${role}`, async () => {
    const h = needHost();
    await h.selectAndUnlock(
      DEMO_ACTORS[role].publicKeys.accountPublicKey,
      DEMO_KEY_PASSWORD,
    );
    h.openObserver('key');
  });
}

/** The action of walk step `step`. */
export function walkAction(step: WalkStep): Promise<void> {
  if (step === 'W2') {
    needHost().openObserver('public');
    advance(step);
    return Promise.resolve();
  }
  if (step === 'W3') {
    return lookAs('auditor').then(() => {
      if (!demoStore.get().error) advance(step);
    });
  }
  if (step === 'W8') {
    advance(step);
    return Promise.resolve();
  }
  if (!isSendStep(step)) return Promise.resolve();
  return guarded(step, () =>
    walkRun(step, async (env) => {
      await runWalkStep(env, step);
      needHost().refresh();
      advance(step);
    }),
  );
}

/** "Run another transfer". */
export function runAnother(): Promise<void> {
  return guarded('another', () =>
    walkRun('another', async (env) => {
      await startAnotherTransfer(env);
      needHost().refresh();
      demoStore.update({ walkStep: 'W1', walkDone: [] });
    }),
  );
}

/** "Reset the demo" (after the visitor confirmed). */
export function resetTheDemo(): Promise<void> {
  return guarded('reset', async () => {
    await needHost().reset();
    demoStore.reset();
  });
}

/** Leaves the demo: the dock closes. */
export function closeDemo() {
  demoStore.update({ active: false });
}
