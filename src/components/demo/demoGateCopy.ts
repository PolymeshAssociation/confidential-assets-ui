/**
 * One sentence per reason the guided demo can't run here. Pure and tested.
 */

import type { DemoGateReason } from '@/services/chainKind';

/** The command that starts a local development chain (README, "Local chain"). */
export const DEV_CHAIN_HINT =
  'Start a local chain with `--dev`, then run the app with `pnpm dev` against ws://localhost:9944.';

export const DEMO_GATE_COPY: Record<DemoGateReason, string> = {
  'not-dev-build':
    'The guided demo is not part of this build. It runs only with `pnpm dev`, against a local development chain.',
  'public-network':
    'This app is connected to a public Polymesh network. The guided demo signs with development keys that anyone knows, so it never runs here.',
  'not-development-chain':
    'The connected chain is not a development chain. The guided demo needs a local chain started with `--dev`.',
  'not-dev-runtime':
    'The connected chain does not run the development runtime (polymesh_dev). The guided demo needs a local chain started with `--dev`.',
  'not-local-node':
    'The connected node is not on this computer. The guided demo runs only against a node at localhost.',
  'no-alice':
    'The development account Alice has no identity on this chain, so the demo cannot onboard its actors. The guided demo needs a chain started with `--dev`.',
};

/** The note shown when the gate is closed. */
export function demoGateSentence(reason: DemoGateReason): string {
  return DEMO_GATE_COPY[reason];
}
