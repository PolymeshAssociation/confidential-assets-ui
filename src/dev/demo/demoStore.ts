/**
 * The guided demo's progress, shared by the walkthrough (on the Guides page) and the dock (on
 * every page): a module store read with `useSyncExternalStore`. Public values and plain
 * strings only: no key, no decrypted value, no bigint.
 */

import { getErrorMessage } from '@/utils/error';
import { useSyncExternalStore } from 'react';
import type { SetupAction, SetupStep } from './plan';
import type { WalkStep } from './walk';

export type StepStatus = 'pending' | 'running' | 'done' | 'skipped' | 'failed';

export interface DemoError {
  /** The step it failed at (S1–S8, W1–W8). */
  step: string;
  message: string;
  /** The error's `code`, when it has one. */
  code: string | null;
}

export interface DemoState {
  /** The dock shows while the demo is active. */
  active: boolean;
  running: boolean;
  /** Per setup step, for the ticks. */
  setup: Partial<Record<SetupStep, StepStatus>>;
  /** The setup plan's role lines and stops, as shown (text). */
  setupLines: string[];
  /** The walk step the visitor is on. */
  walkStep: WalkStep;
  /** Walk steps whose action was taken (or found done on chain). */
  walkDone: WalkStep[];
  error: DemoError | null;
  /** A one-off notice (the chain was reset). */
  notice: string | null;
  /** Another tab holds the run lock. */
  otherTab: boolean;
}

const INITIAL: DemoState = {
  active: false,
  running: false,
  setup: {},
  setupLines: [],
  walkStep: 'W1',
  walkDone: [],
  error: null,
  notice: null,
  otherTab: false,
};

/** Where the visitor is in the walk survives a reload of the tab (step names only). */
const SESSION_KEY = 'polymesh_demo_walk';
const STEP = /^W[1-8]$/;

function loadSession(): Partial<DemoState> {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return {};
    const v = JSON.parse(raw) as Record<string, unknown>;
    const steps = Array.isArray(v.walkDone)
      ? v.walkDone.filter(
          (x): x is WalkStep => typeof x === 'string' && STEP.test(x),
        )
      : [];
    return {
      active: v.active === true,
      walkStep:
        typeof v.walkStep === 'string' && STEP.test(v.walkStep)
          ? (v.walkStep as WalkStep)
          : 'W1',
      walkDone: steps,
    };
  } catch {
    return {};
  }
}

function saveSession(s: DemoState) {
  try {
    sessionStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        active: s.active,
        walkStep: s.walkStep,
        walkDone: s.walkDone,
      }),
    );
  } catch {
    // No session storage (tests, private mode): the walk restarts on reload.
  }
}

let state: DemoState = {
  ...INITIAL,
  ...(typeof sessionStorage === 'undefined' ? {} : loadSession()),
};
const listeners = new Set<() => void>();

export const demoStore = {
  get: (): DemoState => state,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  update(change: Partial<DemoState> | ((s: DemoState) => Partial<DemoState>)) {
    const patch = typeof change === 'function' ? change(state) : change;
    state = { ...state, ...patch };
    saveSession(state);
    for (const l of listeners) l();
  },
  reset() {
    state = { ...INITIAL, active: state.active };
    saveSession(state);
    for (const l of listeners) l();
  },
};

export function useDemoState(): DemoState {
  return useSyncExternalStore(
    demoStore.subscribe,
    demoStore.get,
    demoStore.get,
  );
}

/** The store's record of a setup action starting, finishing or failing. */
export function markSetup(action: SetupAction, status: StepStatus) {
  if (action.kind === 'reset-local') return;
  const step = action.step;
  demoStore.update((s) => ({ setup: { ...s.setup, [step]: status } }));
}

/** An error as the store keeps it: its message and `code`, nothing else. */
export function demoError(step: string, error: unknown): DemoError {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code: unknown }).code)
      : null;
  return {
    step,
    message: getErrorMessage(error),
    code,
  };
}
