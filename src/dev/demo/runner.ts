/**
 * Runs the guided demo against a chain: reads the facts, plans (`plan.ts`), and executes one
 * action at a time, reading again after each, so that every step acts only if the chain and the
 * record say it is needed. It runs the app's own services with the signers and keys it is
 * given (`DemoEnv`): the browser demo passes the dev signer and the key store, the chain test
 * passes its pool slot and keys of its own. A failed step stops the run and is thrown; nothing
 * is swallowed.
 */

import type { ChainRecordScope } from '@/context/chain-record';
import { DEV_ALICE_ADDRESS } from '@/services/chainKind';
import {
  readAccountDid,
  readIsRegisteredForAsset,
} from '@/services/confidential/chainReads';
import type { ChainRecord } from '@/services/confidential/chainRecord';
import { createConfidentialAsset } from '@/services/confidential/createAsset';
import type { DartApi, DartKeylessApi } from '@/services/confidential/dartApi';
import { mintConfidentialAsset } from '@/services/confidential/mintAsset';
import { registerConfidentialAccount } from '@/services/confidential/registerAccount';
import { registerConfidentialAsset } from '@/services/confidential/registerAsset';
import type { RoleClaimStatus } from '@/services/confidential/roleClaims';
import {
  queryIdentityRoleClaims,
  queryRoleRequirements,
} from '@/services/confidential/roleClaims';
import { executeInstantSettlement } from '@/services/confidential/settlement';
import type { AccountAssetStateRecord } from '@/types/asset';
import type { ApiPromise } from '@polkadot/api';
import { AccountPublicKeys } from '@polymesh/dart-wasm';
import { readAssetState, savedBalanceOf } from '../chain/assets';
import { getDid, onboardCalls } from '../chain/identity';
import type { DemoRole, DemoSubmitter } from '../devSigner';
import { DEMO_ROLES } from '../devSigner';
import type { DemoRecord } from './demoRecord';
import { emptyRecord } from './demoRecord';
import type { DemoFacts, SetupAction } from './plan';
import { HOLDERS, ROLE_OF_ACTOR, issueDone, mintDone, planSetup } from './plan';

/** POLYX for each actor's fees: 10,000 (6 decimals), the chain test pool's default. */
export const DEMO_FUNDING = 10_000_000_000n;

/** The demo asset. */
export const DEMO_ASSET = {
  name: 'Demo Bond',
  symbol: 'DBOND',
  decimals: 2,
} as const;

/** Amounts in the smallest unit (2 decimals): 10,000.00 minted, 500.00 issued, 125.00 sent. */
export const DEMO_AMOUNTS = {
  mint: 1_000_000n,
  issue: 50_000n,
  transfer: 12_500n,
} as const;

export const DEMO_MEMO = 'Demo transfer';

export interface PublicKeysHex {
  accountPublicKey: string;
  encryptionPublicKey: string;
}

/** The confidential keys of the actors. */
export interface DemoKeyRing {
  publicKeys(role: DemoRole): PublicKeysHex;
  isStored(role: DemoRole): boolean;
  /** Stores the actor's key in this browser (S3). */
  add(role: DemoRole): Promise<void>;
  /** Runs `operation` with the actor's keys (the worker holds one actor's keys at a time). */
  withKeys<T>(
    role: DemoRole,
    operation: (dart: DartApi) => Promise<T>,
  ): Promise<T>;
  /** For keyless proofs (a settlement's legs). */
  keyless(): DartKeylessApi;
}

/** Saved account states (localStorage in the browser). */
export interface DemoStates {
  read(
    accountPublicKey: string,
    assetId: string,
  ): AccountAssetStateRecord | null;
  persist(record: AccountAssetStateRecord): void;
}

export interface DemoEnv {
  api: ApiPromise;
  address(role: DemoRole): string;
  submitter(role: DemoRole): DemoSubmitter;
  /** Alice, for S1 and S2 only; `null` in the chain test. */
  alice: DemoSubmitter | null;
  keys: DemoKeyRing;
  states: DemoStates;
  loadRecord(): DemoRecord | null;
  saveRecord(record: DemoRecord): void;
  /** Deletes the demo's local data (saved states, settlement records, scan cursors, record). */
  resetLocal(): void;
  /** The session store of public records (`chainRecordStore`). */
  remember?(record: ChainRecord, scopes: ChainRecordScope[]): void;
  onEvent?(event: RunnerEvent): void;
}

export type RunnerEvent =
  | { kind: 'read'; facts: DemoFacts }
  | { kind: 'planned'; actions: SetupAction[] }
  | { kind: 'start'; action: SetupAction }
  | { kind: 'done'; action: SetupAction }
  | { kind: 'reset' };

/** Thrown when the plan says stop: nothing more can be done on this chain. */
export class DemoStopped extends Error {
  readonly code = 'DemoStopped';
  readonly action: Extract<SetupAction, { kind: 'stop' }>;
  constructor(action: Extract<SetupAction, { kind: 'stop' }>) {
    super(`The demo stopped at ${action.step}: ${action.reason}.`);
    this.name = 'DemoStopped';
    this.action = action;
  }
}

// ---------------------------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------------------------

/** The current record, or a new one. */
export function recordOf(env: DemoEnv): DemoRecord {
  return env.loadRecord() ?? emptyRecord();
}

/** The record's anchor block still has its hash: `null` when there is no anchor. */
export async function anchorValid(
  api: ApiPromise,
  record: DemoRecord,
): Promise<boolean | null> {
  if (!record.anchor) return null;
  const best = (await api.rpc.chain.getHeader()).number.toNumber();
  if (record.anchor.block > best) return false;
  const hash = await api.rpc.chain.getBlockHash(record.anchor.block);
  return hash.toHex() === record.anchor.hash;
}

/** Everything the plan needs, read from the chain, the key store and the record. */
export async function readFacts(env: DemoEnv): Promise<DemoFacts> {
  const { api } = env;
  const record = recordOf(env);
  const [valid, aliceDid, requirementsAt] = await Promise.all([
    anchorValid(api, record),
    getDid(api, DEV_ALICE_ADDRESS),
    queryRoleRequirements(api),
  ]);
  const actors = {} as DemoFacts['actors'];
  await Promise.all(
    DEMO_ROLES.map(async (role) => {
      const address = env.address(role);
      const { accountPublicKey } = env.keys.publicKeys(role);
      const [did, accountDid] = await Promise.all([
        getDid(api, address),
        readAccountDid(api, accountPublicKey),
      ]);
      let claim: RoleClaimStatus | null = null;
      const kind = ROLE_OF_ACTOR[role];
      if (did && kind) {
        claim = (await queryIdentityRoleClaims(api, did)).roles[kind];
      }
      actors[role] = {
        address,
        did,
        keyStored: env.keys.isStored(role),
        accountPublicKey,
        accountDid,
        claim,
      };
    }),
  );
  let asset: DemoFacts['asset'] = null;
  const holders: DemoFacts['holders'] = {};
  if (record.assetId !== null && valid !== false) {
    const id = record.assetId;
    const details = await api.query.confidentialAssets.details(id);
    asset = {
      id,
      exists: details.isSome,
      ownerDid: details.isSome ? details.unwrap().ownerDid.toHex() : null,
    };
    await Promise.all(
      HOLDERS.map(async (role) => {
        const { accountPublicKey } = env.keys.publicKeys(role);
        holders[role] = {
          stateSaved: env.states.read(accountPublicKey, String(id)) !== null,
          registeredOnChain: await readIsRegisteredForAsset(
            api,
            accountPublicKey,
            id,
          ),
        };
      }),
    );
  }
  return {
    anchorValid: valid,
    aliceAvailable: env.alice !== null,
    aliceDid,
    requirements: requirementsAt.requirements,
    actors,
    asset,
    holders,
    done: record.done,
  };
}

// ---------------------------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------------------------

function saveRecord(env: DemoEnv, change: (r: DemoRecord) => DemoRecord) {
  env.saveRecord(change(recordOf(env)));
}

function didOf(facts: DemoFacts, role: DemoRole): string {
  const did = facts.actors[role].did;
  if (!did) throw new Error(`The ${role} has no identity yet.`);
  return did;
}

/** The saved state of `role` for `assetId`; throws when there is none. */
export function savedState(
  env: DemoEnv,
  role: DemoRole,
  assetId: number,
): AccountAssetStateRecord {
  const { accountPublicKey } = env.keys.publicKeys(role);
  const record = env.states.read(accountPublicKey, String(assetId));
  if (!record) throw new Error(`No saved state for the ${role}.`);
  return record;
}

/** The balance of a saved state (smallest unit). */
export function savedBalance(
  env: DemoEnv,
  role: DemoRole,
  assetId: number,
): bigint {
  const record = env.states.read(
    env.keys.publicKeys(role).accountPublicKey,
    String(assetId),
  );
  return record ? savedBalanceOf(record) : 0n;
}

async function execute(
  env: DemoEnv,
  action: SetupAction,
  facts: DemoFacts,
): Promise<void> {
  const { api } = env;
  switch (action.kind) {
    case 'stop':
      throw new DemoStopped(action);
    case 'reset-local':
      env.resetLocal();
      env.onEvent?.({ kind: 'reset' });
      return;
    case 'onboard': {
      if (!env.alice) throw new Error('Alice is not available to this run.');
      const calls = action.actors.flatMap((r) =>
        onboardCalls(api, env.address(r), DEMO_FUNDING),
      );
      await env.alice({
        tx: api.tx.utility.batchAll(calls),
        tag: 'utility.batchAll',
      });
      return;
    }
    case 'grant': {
      if (!env.alice) throw new Error('Alice is not available to this run.');
      const calls = action.grants.map((g) =>
        // The claim exactly as the chain's role requirement encodes it (SCALE hex).
        api.tx.identity.addClaim(g.did, g.claimHex, null),
      );
      await env.alice({
        tx: api.tx.utility.batchAll(calls),
        tag: 'utility.batchAll',
      });
      return;
    }
    case 'add-keys':
      for (const r of action.actors) await env.keys.add(r);
      return;
    case 'register-accounts':
      // One actor at a time: the worker holds one actor's keys at a time.
      for (const r of action.actors) {
        const result = await env.keys.withKeys(r, (dart) =>
          registerConfidentialAccount({
            did: didOf(facts, r),
            polkadotApi: api,
            dart,
            submitTransaction: env.submitter(r),
          }),
        );
        env.remember?.(result.chainRecord, [
          { accountPublicKey: result.publicKeys.accountPublicKey },
        ]);
      }
      return;
    case 'create-asset': {
      const auditor = env.keys.publicKeys('auditor');
      const mediator = env.keys.publicKeys('mediator');
      const result = await createConfidentialAsset({
        ...DEMO_ASSET,
        auditors: [auditor.encryptionPublicKey],
        mediators: [mediator.encryptionPublicKey],
        metadata: {
          assetType: 'Debt',
          description: 'The guided demo asset (local development chain).',
        },
        polkadotApi: api,
        submitTransaction: env.submitter('issuer'),
      });
      const assetId = Number(result.assetId);
      env.remember?.(result.chainRecord, [{ assetId: result.assetId }]);
      saveRecord(env, (r) => ({
        ...r,
        anchor: { block: result.blockNumber, hash: result.blockHash },
        assetId,
        issuanceId: null,
        settlementId: null,
        done: [],
        actors: Object.fromEntries(
          DEMO_ROLES.map((role) => [
            role,
            {
              address: env.address(role),
              did: didOf(facts, role),
              accountPublicKey: env.keys.publicKeys(role).accountPublicKey,
            },
          ]),
        ),
      }));
      return;
    }
    case 'register-asset':
      // One update per state per block, and each waits for finality: one at a time.
      for (const r of action.actors) {
        const result = await env.keys.withKeys(r, (dart) =>
          registerConfidentialAsset({
            assetId: action.assetId,
            did: didOf(facts, r),
            polkadotApi: api,
            dart,
            submitTransaction: env.submitter(r),
            persistState: env.states.persist,
            readState: env.states.read,
          }),
        );
        env.remember?.(result.chainRecord, [
          {
            accountPublicKey: result.accountAssetState.accountPublicKey,
            assetId: String(action.assetId),
          },
        ]);
      }
      return;
    case 'mint': {
      const result = await env.keys.withKeys('issuer', (dart) =>
        mintConfidentialAsset({
          did: didOf(facts, 'issuer'),
          amount: DEMO_AMOUNTS.mint,
          record: savedState(env, 'issuer', action.assetId),
          polkadotApi: api,
          dart,
          submitTransaction: env.submitter('issuer'),
          persistState: env.states.persist,
        }),
      );
      env.remember?.(result.chainRecord, [{ assetId: String(action.assetId) }]);
      saveRecord(env, (r) => ({
        ...r,
        done: [...r.done, mintDone(action.assetId)],
      }));
      return;
    }
    case 'issue': {
      const result = await issue(env, action.assetId);
      saveRecord(env, (r) => ({
        ...r,
        issuanceId: result.settlementId,
        done: [...r.done, issueDone(action.assetId)],
      }));
      return;
    }
  }
}

/** S8: the issuer sends Investor A `DEMO_AMOUNTS.issue` in one instant settlement. */
export async function issue(env: DemoEnv, assetId: number) {
  const { api } = env;
  const { state, mediators } = await readAssetState(api, assetId);
  const sender = new AccountPublicKeys(env.keys.publicKeys('issuer'));
  const receiver = new AccountPublicKeys(env.keys.publicKeys('investorA'));
  const roleOf = new Map(
    DEMO_ROLES.map((r) => [
      env.keys.publicKeys(r).accountPublicKey.toLowerCase(),
      r,
    ]),
  );
  try {
    const result = await executeInstantSettlement({
      legs: [
        {
          amount: DEMO_AMOUNTS.issue,
          senderPublicKeys: sender,
          receiverPublicKeys: receiver,
          assetState: state,
          mediatorAccountKeys: mediators,
        },
      ],
      memo: 'Demo issuance',
      submitter: env.address('issuer'),
      polkadotApi: api,
      dart: env.keys.keyless(),
      withKeys: (account, operation) => {
        const role = roleOf.get(account.toLowerCase());
        if (!role) throw new Error(`No demo key for ${account}.`);
        return env.keys.withKeys(role, operation);
      },
      submitTransaction: env.submitter('issuer'),
      readState: env.states.read,
      persistState: env.states.persist,
    });
    env.remember?.(result.chainRecord, [
      { settlementId: result.settlementId },
      { settlementId: result.settlementId, legId: 0 },
    ]);
    return result;
  } finally {
    sender.free();
    receiver.free();
    state.free();
  }
}

/** The actions setup would take now, without taking them. */
export async function previewSetup(env: DemoEnv): Promise<SetupAction[]> {
  return planSetup(await readFacts(env));
}

/** At most this many actions per run: a plan that never empties is a bug, not a loop. */
const MAX_ACTIONS = 20;

/**
 * Runs setup (S1–S8) until the plan is empty. Each action is followed by a fresh read.
 * @throws DemoStopped when the plan says stop; the error of a failed step otherwise
 */
export async function runSetup(env: DemoEnv): Promise<void> {
  for (let i = 0; i < MAX_ACTIONS; i++) {
    const facts = await readFacts(env);
    env.onEvent?.({ kind: 'read', facts });
    const actions = planSetup(facts);
    env.onEvent?.({ kind: 'planned', actions });
    const next = actions[0];
    if (!next) return;
    env.onEvent?.({ kind: 'start', action: next });
    await execute(env, next, facts);
    env.onEvent?.({ kind: 'done', action: next });
  }
  throw new Error('The demo setup did not settle: please report this.');
}
