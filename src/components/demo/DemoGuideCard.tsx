/**
 * The guided demo's place on the Guides page: the walkthrough where the demo can run (a
 * development build, and an open gate), otherwise why not. In a production build `loadDemo`
 * is null and this never loads the dev-only code.
 */

import { useDemoGate } from '@/hooks/useDemoGate';
import { Loader, Text } from '@mantine/core';
import { Suspense, lazy } from 'react';
import { DemoUnavailableNote } from './DemoUnavailableNote';
import { loadDemo } from './loadDemo';

const load = loadDemo;
const Walkthrough = load
  ? lazy(() => load().then((m) => ({ default: m.DemoWalkthrough })))
  : null;

export function DemoGuideCard() {
  const gate = useDemoGate();
  if (!Walkthrough) return <DemoUnavailableNote reason="not-dev-build" />;
  if (gate === null) {
    return (
      <Text size="sm" c="dimmed">
        Checking the connected chain…
      </Text>
    );
  }
  if (!gate.ok) return <DemoUnavailableNote reason={gate.reason} />;
  return (
    <Suspense fallback={<Loader size="sm" />}>
      <Walkthrough />
    </Suspense>
  );
}
