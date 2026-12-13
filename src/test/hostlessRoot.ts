/**
 * A React root for unit tests without a DOM (the suite runs in `node`), for trees that render
 * no host elements: providers, hooks and components whose children are mocked to `null`. It
 * runs effects, state updates and `useSyncExternalStore` as the browser would, which a string
 * render does not.
 */

import type { ReactNode } from 'react';
import { act, createElement } from 'react';
import { vi } from 'vitest';

export interface HostlessRoot {
  /** Renders `node` and flushes its effects. */
  render(node: ReactNode): Promise<void>;
  unmount(): Promise<void>;
}

/**
 * Stubs the few `window`/`document` members react-dom reads, and returns a root on a stand-in
 * container. Undo the stubs with `vi.unstubAllGlobals()`.
 */
export async function createHostlessRoot(): Promise<HostlessRoot> {
  const doc = {
    nodeType: 9,
    activeElement: null,
    defaultView: null,
    addEventListener() {},
    removeEventListener() {},
  } as Record<string, unknown>;
  const container = {
    nodeType: 1,
    nodeName: 'DIV',
    tagName: 'DIV',
    ownerDocument: doc,
    childNodes: [],
    firstChild: null,
    addEventListener() {},
    removeEventListener() {},
    appendChild() {},
    insertBefore() {},
    removeChild() {},
  };
  doc.documentElement = container;
  vi.stubGlobal('window', {
    document: doc,
    event: undefined,
    HTMLIFrameElement: class {},
    addEventListener() {},
    removeEventListener() {},
  });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container as unknown as Element);
  return {
    render: (node) =>
      act(async () => {
        root.render(node);
      }),
    unmount: () =>
      act(async () => {
        root.unmount();
      }),
  };
}

export interface HostlessHook<R> {
  /** What the hook returned in the last render. */
  current(): R;
  /** What it returned in every render, in order. */
  renders: R[];
  /** Renders again (after a test changed what its mocks return). */
  rerender(): Promise<void>;
  unmount(): Promise<void>;
}

/**
 * Renders `use` in a probe component on a hostless root and records what each render
 * returned. Undo the root's stubs with `vi.unstubAllGlobals()`.
 */
export async function renderHostlessHook<R>(
  use: () => R,
): Promise<HostlessHook<R>> {
  const renders: R[] = [];
  const Probe = () => {
    renders.push(use());
    return null;
  };
  const root = await createHostlessRoot();
  await root.render(createElement(Probe));
  return {
    current: () => renders[renders.length - 1]!,
    renders,
    rerender: () => root.render(createElement(Probe)),
    unmount: () => root.unmount(),
  };
}
