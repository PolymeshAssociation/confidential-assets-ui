/**
 * The guided demo's gate for the connected chain (`readDemoGate`): `null` while checking.
 * Read again when the network changes.
 */

import { loadDemo } from '@/components/demo/loadDemo';
import { NODE_URL } from '@/config/env';
import { usePolymesh } from '@/hooks/usePolymesh';
import type { DemoGate } from '@/services/chainKind';
import { readDemoGate } from '@/services/chainKind';
import { useEffect, useState } from 'react';

export function useDemoGate(
  devBuild: boolean = loadDemo !== null,
): DemoGate | null {
  const { polkadotApi, genesisHash } = usePolymesh();
  const [gate, setGate] = useState<{ key: string; gate: DemoGate } | null>(
    null,
  );
  const key = `${genesisHash}:${devBuild}`;

  useEffect(() => {
    if (!polkadotApi) return;
    let live = true;
    void readDemoGate(polkadotApi, { devBuild, nodeUrl: NODE_URL }).then(
      (g) => {
        if (live) setGate({ key, gate: g });
      },
    );
    return () => {
      live = false;
    };
  }, [polkadotApi, devBuild, key]);

  if (!devBuild) return { ok: false, reason: 'not-dev-build' };
  return gate?.key === key ? gate.gate : null;
}
