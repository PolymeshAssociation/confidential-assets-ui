/**
 * Mounted once in the app. In a development build with an open gate it loads the demo's root
 * (its controller and the dock, which shows only while a demo is active). In a production build
 * `loadDemo` is null and this renders nothing.
 */

import { useDemoGate } from '@/hooks/useDemoGate';
import { Suspense, lazy } from 'react';
import { loadDemo } from './loadDemo';

const load = loadDemo;
const Root = load
  ? lazy(() => load().then((m) => ({ default: m.DemoRoot })))
  : null;

export function DemoMount() {
  const gate = useDemoGate();
  if (!Root || !gate?.ok) return null;
  return (
    <Suspense fallback={null}>
      <Root />
    </Suspense>
  );
}
