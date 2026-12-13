import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig } from 'vitest/config';

// Integration tests against a local dev chain (ws://localhost:9944).
// Run with `pnpm test:chain`; they are not part of `pnpm test`.
//
// The global setup makes a pool of funded signers and identities, one slot per worker
// (src/test/chain/pool.ts). Each file signs only with its worker's slot, so files run in
// parallel, one per worker, without sharing a nonce.
const slots = Number(process.env.CHAIN_TEST_SLOTS ?? 6);

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: 'node',
    include: ['src/**/*.chain.test.ts'],
    testTimeout: 60_000,
    globalSetup: ['src/test/chain/globalSetup.ts'],
    // The teardown sends the pool's POLYX back to Alice: a block or two.
    teardownTimeout: 60_000,
    fileParallelism: true,
    maxWorkers: slots,
  },
});
