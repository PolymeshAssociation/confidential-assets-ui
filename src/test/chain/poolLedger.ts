/**
 * A record of the pools this checkout has funded and not yet returned, so a run that was
 * killed before its teardown (Ctrl-C, SIGTERM: Vitest exits without running it) doesn't
 * strand its POLYX: the next run's global setup sends it back to Alice (`sweepStrandedPools`).
 *
 * Kept in `node_modules/.cache/chain-tests/pools.json` (git-ignored). Each entry holds a run's
 * pool ID, which with the public dev phrase gives its members' keys: fine for dev-chain
 * accounts, but never log it.
 */

import type { ApiPromise } from '@polkadot/api';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { poolMemberUris, sweepToAlice } from './pool';

export interface PoolLedgerEntry {
  runId: string;
  slotCount: number;
  nodeUrl: string;
  /** The Vitest process that funded it: its pool is in use while that process lives. */
  pid: number;
}

const LEDGER_PATH = join(
  process.cwd(),
  'node_modules',
  '.cache',
  'chain-tests',
  'pools.json',
);

function readLedger(): PoolLedgerEntry[] {
  try {
    return JSON.parse(readFileSync(LEDGER_PATH, 'utf8')) as PoolLedgerEntry[];
  } catch {
    return [];
  }
}

function writeLedger(entries: PoolLedgerEntry[]): void {
  mkdirSync(dirname(LEDGER_PATH), { recursive: true });
  writeFileSync(LEDGER_PATH, JSON.stringify(entries, null, 2));
}

/** Records a pool before it is funded. */
export function recordPool(entry: PoolLedgerEntry): void {
  writeLedger([...readLedger().filter((e) => e.runId !== entry.runId), entry]);
}

/** Forgets a pool whose POLYX is back with Alice. */
export function forgetPool(runId: string): void {
  writeLedger(readLedger().filter((e) => e.runId !== runId));
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Sends back to Alice the POLYX of every recorded pool on `nodeUrl` whose run has ended (its
 * process is gone), and forgets those whose every send went through.
 * @returns how many pools were swept, and the POLYX (6 decimals) they still held
 */
export async function sweepStrandedPools(
  api: ApiPromise,
  nodeUrl: string,
): Promise<{ pools: number; returned: bigint }> {
  const stranded = readLedger().filter(
    (e) => e.nodeUrl === nodeUrl && !isAlive(e.pid),
  );
  let returned = 0n;
  for (const entry of stranded) {
    const { held, failed } = await sweepToAlice(
      api,
      poolMemberUris(entry.runId, entry.slotCount),
    );
    returned += held.reduce((a, b) => a + b, 0n);
    if (failed === 0) forgetPool(entry.runId);
  }
  return { pools: stranded.length, returned };
}
