/**
 * Guided Demo
 *
 * The guided demo: scripted actors run one transfer on a local development chain. The text is
 * the demo's own (src/dev/demo/demoCopy.ts holds the steps); this entry only places it.
 */

import type { Guide } from './types';

export const demoGuides: Guide[] = [
  {
    id: 'guided-demo',
    title: 'Watch one transfer three ways',
    description:
      'Five scripted actors run one transfer on your local development chain. You look at it three ways: as an observer with no key, as the asset’s auditor, and as a party.',
    interactive: 'demo',
    prerequisites: [
      'The app running with pnpm dev (the demo is not part of a production build)',
      'A local Polymesh chain started with the --dev flag, at ws://localhost:9944 (see the README, "Local Dev Chain")',
    ],
    relatedGuides: ['observer-view', 'what-are-confidential-assets'],
  },
];
