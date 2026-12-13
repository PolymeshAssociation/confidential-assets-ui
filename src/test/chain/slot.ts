/**
 * A chain test file's signers: its worker's slot of the pool (see `pool.ts`).
 */

import type { KeyringPair } from '@/dev/chain/accounts';
import { devKeyring } from '@/dev/chain/accounts';
import { inject } from 'vitest';
import type { SlotRole } from './pool';

/** A pool member: a funded account and its identity, with its role claims (`SLOT_CLAIMS`). */
export interface SlotMember {
  pair: KeyringPair;
  did: string;
}

export type Slot = Record<SlotRole, SlotMember>;

/**
 * This file's slot: the one of its worker (`VITEST_POOL_ID`, 1 to `maxWorkers`). Files that
 * run at the same time are in different workers, so they never share a signer; files that run
 * one after another in a worker share its slot, so a file must not assume its identities are
 * new (they may already hold other DART accounts and assets).
 */
export async function takeSlot(): Promise<Slot> {
  const pool = inject('chainTestPool');
  if (!pool) {
    throw new Error(
      'No chain test pool: run chain tests with `pnpm test:chain` (vitest.chain.config.ts)',
    );
  }
  const poolId = Number(process.env.VITEST_POOL_ID ?? '1');
  const info = pool.slots[poolId - 1];
  if (!info) {
    throw new Error(
      `No slot for worker ${poolId}: the pool has ${pool.slots.length} (CHAIN_TEST_SLOTS must be at least maxWorkers)`,
    );
  }
  const keyring = await devKeyring();
  const slot = {} as Slot;
  for (const [role, member] of Object.entries(info) as [
    SlotRole,
    (typeof info)[SlotRole],
  ][]) {
    slot[role] = { pair: keyring.addFromUri(member.uri), did: member.did };
  }
  return slot;
}
