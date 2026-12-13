/**
 * The pool of funded signers and identities the chain tests run with.
 *
 * The global setup (`globalSetup.ts`) makes it once per `pnpm test:chain` run, before any file
 * starts, and hands it to the files with Vitest `provide`/`inject`. It has one slot per
 * parallel worker; a file takes its worker's slot (`takeSlot`), so two files that run at the
 * same time never sign with the same account. Only the global setup signs as Alice (the dev
 * chain's CDD provider and trusted claim issuer).
 *
 * Every slot has the same members, each an account with its own identity, POLYX for fees and
 * the role claims below. Their keys are derived from a seed made for the run, so runs never
 * share nonces or identities.
 */

import { devAccount, devKeyring } from '@/dev/chain/accounts';
import { getDid, onboardCalls } from '@/dev/chain/identity';
import type { ConfidentialRole } from '@/dev/chain/roles';
import { roleClaimCalls } from '@/dev/chain/roles';
import { sendAs } from '@/dev/chain/tx';
import type { ApiPromise } from '@polkadot/api';

/**
 * A slot's members. Sized from what the files use: at most an issuer, a receiver, a mediator
 * and an auditor (settlement), and an identity the chain refuses for every role (the mint
 * test's outsider, and the signer that pads the account tree).
 */
export type SlotRole = 'issuer' | 'receiver' | 'mediator' | 'auditor' | 'fee';

/**
 * The role claims each member's identity gets. The issuer creates assets and audits its own
 * (`setupTestIssuer`); the receiver is also a mediator and auditor in the settlement scenarios;
 * `fee` has none, so it can show a refusal for a missing claim. `fee` also gets an AssetCreator
 * claim that has already expired (`FEE_EXPIRED_CLAIM`), which the chain refuses as well.
 */
export const SLOT_CLAIMS: Record<SlotRole, ConfidentialRole[]> = {
  issuer: ['AssetCreator', 'Auditor'],
  receiver: ['Mediator', 'Auditor'],
  mediator: ['Mediator', 'Auditor'],
  auditor: ['Auditor'],
  fee: [],
};

const SLOT_ROLES = Object.keys(SLOT_CLAIMS) as SlotRole[];

/**
 * The expired claim each slot's `fee` member gets: AssetCreator, expiring 1 ms after the epoch.
 * Added in its own transaction after the others, so a refusal leaves the pool usable
 * (`ChainTestPool.feeClaimExpired` says whether it was added).
 */
export const FEE_EXPIRED_CLAIM: { role: ConfidentialRole; expiry: number } = {
  role: 'AssetCreator',
  expiry: 1,
};

/** One member, as the global setup hands it over (plain data: it is structured-cloned). */
export interface SlotMemberInfo {
  /** Keyring URI (sr25519, dev phrase) of the member's account. */
  uri: string;
  address: string;
  /** The account's identity (0x hex). */
  did: string;
}

export type SlotInfo = Record<SlotRole, SlotMemberInfo>;

export interface ChainTestPool {
  /** The run's seed: part of every member's derivation path. */
  runId: string;
  slots: SlotInfo[];
  /** Each `fee` member holds `FEE_EXPIRED_CLAIM` (false: the chain refused to add it). */
  feeClaimExpired: boolean;
}

declare module 'vitest' {
  export interface ProvidedContext {
    chainTestPool: ChainTestPool;
  }
}

/** Slots, and so parallel files: `CHAIN_TEST_SLOTS`, default 6. */
export function chainTestSlotCount(): number {
  const raw = process.env.CHAIN_TEST_SLOTS;
  const count = raw === undefined ? 6 : Number(raw);
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`CHAIN_TEST_SLOTS must be a positive integer, not ${raw}`);
  }
  return count;
}

/**
 * POLYX (6 decimals) each pool member gets for fees: `CHAIN_TEST_FUNDING` whole POLYX, default
 * 10,000. The global teardown sends what is left back to Alice (`returnPoolFunds`), so a run
 * costs Alice only the fees.
 */
function chainTestFunding(): bigint {
  const raw = process.env.CHAIN_TEST_FUNDING;
  const polyx = raw === undefined ? 10_000 : Number(raw);
  if (!Number.isInteger(polyx) || polyx < 1) {
    throw new Error(
      `CHAIN_TEST_FUNDING must be a positive integer, not ${raw}`,
    );
  }
  return BigInt(polyx) * 1_000_000n;
}

/** A new seed for a run: the time and some randomness. */
export function newRunId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** A member's keyring URI (sr25519, dev phrase) in the pool of run `runId`. */
function memberUri(runId: string, slot: number, role: SlotRole): string {
  return `//chain-test//${runId}//slot${slot}//${role}`;
}

/** Every member's URI in a pool of `slotCount` slots made by run `runId`. */
export function poolMemberUris(runId: string, slotCount: number): string[] {
  return Array.from({ length: slotCount }, (_, slot) =>
    SLOT_ROLES.map((role) => memberUri(runId, slot, role)),
  ).flat();
}

/**
 * Makes the pool: Alice onboards every member in one `utility.batchAll`, then adds every role
 * claim in another, each waiting for inclusion only (files validate against the best block).
 * A third transaction adds the `fee` members' expired claim; its failure is reported, not
 * thrown. If anything else fails once the members are funded, their POLYX goes back to Alice
 * (`sweepToAlice`) before the error is rethrown.
 */
export async function createPool(
  api: ApiPromise,
  slotCount: number,
  runId: string = newRunId(),
  funding: bigint = chainTestFunding(),
): Promise<ChainTestPool> {
  const keyring = await devKeyring();
  const alice = await devAccount('Alice');
  const members = Array.from({ length: slotCount }, (_, slot) =>
    SLOT_ROLES.map((role) => {
      const uri = memberUri(runId, slot, role);
      return { slot, role, uri, address: keyring.addFromUri(uri).address };
    }),
  ).flat();

  await sendAs(
    api,
    alice,
    api.tx.utility.batchAll(
      members.flatMap((m) => onboardCalls(api, m.address, funding)),
    ),
    undefined,
    'inBlock',
  );
  try {
    const dids = await Promise.all(members.map((m) => getDid(api, m.address)));
    const withDids = members.map((m, i) => {
      const did = dids[i];
      if (!did) throw new Error(`Onboarding ${m.address} gave it no identity`);
      return { ...m, did };
    });

    await sendAs(
      api,
      alice,
      api.tx.utility.batchAll(
        withDids.flatMap((m) =>
          roleClaimCalls(api, m.did, SLOT_CLAIMS[m.role]),
        ),
      ),
      undefined,
      'inBlock',
    );

    let feeClaimExpired = true;
    try {
      await sendAs(
        api,
        alice,
        api.tx.utility.batchAll(
          withDids
            .filter((m) => m.role === 'fee')
            .flatMap((m) =>
              roleClaimCalls(
                api,
                m.did,
                [FEE_EXPIRED_CLAIM.role],
                FEE_EXPIRED_CLAIM.expiry,
              ),
            ),
        ),
        undefined,
        'inBlock',
      );
    } catch (err) {
      feeClaimExpired = false;
      console.warn(
        "[chain tests] the chain refused the fee members' expired claim:",
        err,
      );
    }

    const slots = Array.from({ length: slotCount }, (_, slot) => {
      const info = {} as SlotInfo;
      for (const m of withDids.filter((w) => w.slot === slot)) {
        info[m.role] = { uri: m.uri, address: m.address, did: m.did };
      }
      return info;
    });
    return { runId, slots, feeClaimExpired };
  } catch (err) {
    await sweepToAlice(
      api,
      members.map((m) => m.uri),
    ).catch(() => undefined);
    throw err;
  }
}

/**
 * Sends the POLYX of each account in `uris` back to Alice (`balances.transferAll`, each
 * account signing its own, all in one block). Accounts with nothing to send are skipped; one
 * failure doesn't stop the others.
 * @returns what each account held before (6 decimals, in `uris` order), and how many sends
 *   failed
 */
export async function sweepToAlice(
  api: ApiPromise,
  uris: string[],
): Promise<{ held: bigint[]; failed: number }> {
  const keyring = await devKeyring();
  const alice = await devAccount('Alice');
  const pairs = uris.map((uri) => keyring.addFromUri(uri));
  const held = await Promise.all(
    pairs.map(async (pair) =>
      (await api.query.system.account(pair.address)).data.free.toBigInt(),
    ),
  );
  const results = await Promise.allSettled(
    pairs.map((pair, i) =>
      held[i] === 0n
        ? Promise.resolve(undefined)
        : sendAs(
            api,
            pair,
            api.tx.balances.transferAll(alice.address, false),
            undefined,
            'inBlock',
          ),
    ),
  );
  return {
    held,
    failed: results.filter((r) => r.status === 'rejected').length,
  };
}

/**
 * Sends each pool member's remaining POLYX back to Alice (`sweepToAlice`). The global teardown
 * calls it once every file has finished.
 * @returns the POLYX (6 decimals) the run spent: in total, and by the member that spent most;
 *   and how many sends failed
 */
export async function returnPoolFunds(
  api: ApiPromise,
  pool: ChainTestPool,
  funding: bigint = chainTestFunding(),
): Promise<{ spent: bigint; maxSpent: bigint; failed: number }> {
  const uris = pool.slots.flatMap((slot) =>
    Object.values(slot).map((m) => m.uri),
  );
  const { held, failed } = await sweepToAlice(api, uris);
  let spent = 0n;
  let maxSpent = 0n;
  for (const free of held) {
    const used = funding - free;
    spent += used;
    if (used > maxSpent) maxSpent = used;
  }
  return { spent, maxSpent, failed };
}
