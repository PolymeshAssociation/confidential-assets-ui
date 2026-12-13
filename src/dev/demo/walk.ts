/**
 * Part 2 of the guided demo: one transfer of `DEMO_AMOUNTS.transfer` from Investor A to
 * Investor B, followed through the observer, auditor and party views. Each step with a
 * transaction reads the settlement first and acts only if the chain does not already show it
 * done (`walkFacts` → `nextWalkAction`), so a retried or repeated step sends nothing twice.
 */

import {
  affirmSettlementMediator,
  affirmSettlementReceiver,
  affirmSettlementSender,
  claimAssets,
  updateSenderCounter,
} from '@/services/confidential/settlement';
import { createSettlement } from '@/services/confidential/settlement/createSettlement';
import type { LegStatus } from '@/types/settlement';
import type { ApiPromise } from '@polkadot/api';
import { AccountPublicKeys } from '@polymesh/dart-wasm';
import { readAssetState } from '../chain/assets';
import type { DemoRole } from '../devSigner';
import type { DemoEnv } from './runner';
import {
  DEMO_AMOUNTS,
  DEMO_MEMO,
  anchorValid,
  issue,
  recordOf,
  savedBalance,
  savedState,
} from './runner';

/** The walk's steps. W2, W3 and W8 only look; the others send. */
export type WalkStep = 'W1' | 'W2' | 'W3' | 'W4' | 'W5' | 'W6' | 'W7' | 'W8';

export const WALK_STEPS: readonly WalkStep[] = [
  'W1',
  'W2',
  'W3',
  'W4',
  'W5',
  'W6',
  'W7',
  'W8',
];

/** The steps that send a transaction. */
export type WalkSendStep = 'W1' | 'W4' | 'W5' | 'W6' | 'W7';

export const isSendStep = (step: WalkStep): step is WalkSendStep =>
  step === 'W1' ||
  step === 'W4' ||
  step === 'W5' ||
  step === 'W6' ||
  step === 'W7';

/** The settlement as the chain has it now. */
export interface WalkFacts {
  /** `settlementState`; undefined when the chain has no such settlement. */
  settlement: string | undefined;
  sender: LegStatus | undefined;
  receiver: LegStatus | undefined;
  mediator: LegStatus | undefined;
}

export type WalkAction =
  | { kind: 'create' }
  | { kind: 'affirm-sender' }
  | { kind: 'affirm-receiver' }
  | { kind: 'accept-mediator' }
  | { kind: 'claim' }
  | { kind: 'update-counter' };

/** The action `step` still needs, or null when the chain already shows it done. Pure. */
export function walkActionFor(
  step: WalkSendStep,
  facts: WalkFacts | null,
): WalkAction[] {
  if (step === 'W1') return facts === null ? [{ kind: 'create' }] : [];
  if (!facts) return [];
  const pending = facts.settlement === 'Pending';
  switch (step) {
    case 'W4':
      return pending && facts.sender === 'Pending'
        ? [{ kind: 'affirm-sender' }]
        : [];
    case 'W5':
      return pending && facts.receiver === 'Pending'
        ? [{ kind: 'affirm-receiver' }]
        : [];
    case 'W6':
      return pending && facts.mediator === 'Pending'
        ? [{ kind: 'accept-mediator' }]
        : [];
    case 'W7': {
      if (facts.settlement !== 'Executed') return [];
      const out: WalkAction[] = [];
      if (facts.receiver !== 'Finalized') out.push({ kind: 'claim' });
      if (facts.sender !== 'Finalized') out.push({ kind: 'update-counter' });
      return out;
    }
  }
}

/** Where a walk of a transfer in this state resumes (after a reload). Pure. */
export function resumeStep(facts: WalkFacts): WalkStep {
  if (facts.settlement === undefined) return 'W1';
  if (facts.settlement === 'Finalized') return 'W8';
  if (facts.settlement === 'Executed') return 'W7';
  if (facts.mediator === 'Affirmed') return 'W7';
  if (facts.receiver === 'Affirmed') return 'W6';
  if (facts.sender === 'Affirmed') return 'W5';
  return 'W2';
}

/** Whether the chain shows `step` done. A step that did nothing is not done. Pure. */
export function walkStepDone(
  step: WalkSendStep,
  facts: WalkFacts | null,
): boolean {
  if (!facts || facts.settlement === undefined) return false;
  const executed =
    facts.settlement === 'Executed' || facts.settlement === 'Finalized';
  const affirmed = (s: LegStatus | undefined) =>
    s === 'Affirmed' || s === 'Finalized';
  switch (step) {
    case 'W1':
      return true;
    case 'W4':
      return executed || affirmed(facts.sender);
    case 'W5':
      return executed || affirmed(facts.receiver);
    case 'W6':
      return executed || affirmed(facts.mediator);
    case 'W7':
      return facts.settlement === 'Finalized';
  }
}

/** Why a walk step can't go on. Matched by `code`. */
export type WalkStopCode = 'ChainReset' | 'TransferMissing' | 'StepNotDone';

export class WalkStopped extends Error {
  readonly code: WalkStopCode;
  constructor(code: WalkStopCode, message: string) {
    super(message);
    this.name = 'WalkStopped';
    this.code = code;
  }
}

/**
 * The record still describes this chain: its anchor block has the hash it had when the asset
 * was created. A chain restarted with `--tmp` has the same genesis hash, so the record survives
 * the restart and only the anchor tells.
 * @throws WalkStopped `ChainReset` when it does not
 */
async function assertSameChain(env: DemoEnv): Promise<void> {
  if ((await anchorValid(env.api, recordOf(env))) !== true) {
    throw new WalkStopped('ChainReset', 'The development chain was reset.');
  }
}

/**
 * Where the walk stands on this chain, for the walkthrough when it mounts: `reset` when the
 * record belongs to an earlier chain, the step to resume at when the recorded transfer is on
 * chain, `null` when there is nothing to check or nothing recorded.
 */
export async function walkPosition(
  env: Pick<DemoEnv, 'api' | 'loadRecord'>,
): Promise<'reset' | WalkStep | null> {
  const record = env.loadRecord();
  if (!record || record.assetId === null) return null;
  if ((await anchorValid(env.api, record)) !== true) return 'reset';
  if (!record.settlementId) return null;
  const facts = await walkFacts(env.api, record.settlementId);
  return facts.settlement === undefined ? null : resumeStep(facts);
}

/** The settlement's state and its one leg's affirmations. */
export async function walkFacts(
  api: ApiPromise,
  settlementId: string,
): Promise<WalkFacts> {
  const q = api.query.confidentialAssets;
  const [state, sender, receiver, mediator] = await Promise.all([
    q.settlementState(settlementId),
    q.legAffirmationStatus(settlementId, 0, 'Sender'),
    q.legAffirmationStatus(settlementId, 0, 'Receiver'),
    q.legAffirmationStatus(settlementId, 0, { Mediator: 0 }),
  ]);
  const status = (o: typeof sender) =>
    o.isSome ? (o.unwrap().type as LegStatus) : undefined;
  return {
    settlement: state.isSome ? state.unwrap().type : undefined,
    sender: status(sender),
    receiver: status(receiver),
    mediator: status(mediator),
  };
}

function walkIds(env: DemoEnv): {
  assetId: number;
  settlementId: string | null;
} {
  const record = recordOf(env);
  if (record.assetId === null) throw new Error('Set the stage first.');
  return { assetId: record.assetId, settlementId: record.settlementId };
}

const legScope = (settlementId: string) => [
  { settlementId },
  { settlementId, legId: 0 },
];

/**
 * Runs one walk step's transactions, those the chain does not already show done.
 * @returns the number of transactions sent
 */
export async function runWalkStep(
  env: DemoEnv,
  step: WalkSendStep,
): Promise<number> {
  const { api } = env;
  const { assetId, settlementId } = walkIds(env);
  await assertSameChain(env);
  const facts = settlementId ? await walkFacts(api, settlementId) : null;
  if (facts && facts.settlement === undefined) {
    throw new WalkStopped(
      'TransferMissing',
      'The chain has no transfer with the recorded ID.',
    );
  }
  const actions = walkActionFor(step, facts);
  for (const action of actions) await runWalkAction(env, action, assetId);
  const id = walkIds(env).settlementId;
  const after = id ? await walkFacts(api, id) : null;
  if (!walkStepDone(step, after)) {
    throw new WalkStopped(
      'StepNotDone',
      `The chain does not show ${step} done: the transfer is ${after?.settlement ?? 'not on chain'}.`,
    );
  }
  return actions.length;
}

/** The proof parameters of a leg step for `role`'s saved state. */
function legParams(env: DemoEnv, role: DemoRole, assetId: number) {
  const { settlementId } = walkIds(env);
  if (!settlementId) throw new Error('There is no transfer yet.');
  return {
    settlementId,
    legId: 0,
    assetId: String(assetId),
    record: savedState(env, role, assetId),
    polkadotApi: env.api,
    submitTransaction: env.submitter(role),
    persistState: env.states.persist,
  };
}

async function runWalkAction(
  env: DemoEnv,
  action: WalkAction,
  assetId: number,
): Promise<void> {
  const amount = DEMO_AMOUNTS.transfer;
  switch (action.kind) {
    case 'create': {
      const result = await createTransfer(env, assetId);
      env.saveRecord({ ...recordOf(env), settlementId: result.settlementId });
      env.remember?.(result.chainRecord, legScope(result.settlementId));
      return;
    }
    case 'affirm-sender': {
      const params = legParams(env, 'investorA', assetId);
      const result = await env.keys.withKeys('investorA', (dart) =>
        affirmSettlementSender({ ...params, amount, dart }),
      );
      env.remember?.(result.chainRecord, legScope(params.settlementId));
      return;
    }
    case 'affirm-receiver': {
      const params = legParams(env, 'investorB', assetId);
      const result = await env.keys.withKeys('investorB', (dart) =>
        affirmSettlementReceiver({ ...params, amount, dart }),
      );
      env.remember?.(result.chainRecord, legScope(params.settlementId));
      return;
    }
    case 'accept-mediator': {
      const { settlementId } = walkIds(env);
      const result = await env.keys.withKeys('mediator', (dart) =>
        affirmSettlementMediator({
          settlementId: settlementId!,
          legId: 0,
          assetId: String(assetId),
          amount,
          accept: true,
          polkadotApi: env.api,
          dart,
          submitTransaction: env.submitter('mediator'),
        }),
      );
      env.remember?.(result.chainRecord, legScope(settlementId!));
      return;
    }
    case 'claim': {
      const params = legParams(env, 'investorB', assetId);
      const result = await env.keys.withKeys('investorB', (dart) =>
        claimAssets({ ...params, dart }),
      );
      env.remember?.(result.chainRecord, legScope(params.settlementId));
      return;
    }
    case 'update-counter': {
      const params = legParams(env, 'investorA', assetId);
      const result = await env.keys.withKeys('investorA', (dart) =>
        updateSenderCounter({ ...params, dart }),
      );
      env.remember?.(result.chainRecord, legScope(params.settlementId));
      return;
    }
  }
}

/**
 * W1: the issuer's signing account sends the transfer. It is no party to the leg: the leg's
 * proof is keyless, built from the parties' public keys.
 */
async function createTransfer(env: DemoEnv, assetId: number) {
  const { state } = await readAssetState(env.api, assetId);
  const sender = new AccountPublicKeys(env.keys.publicKeys('investorA'));
  const receiver = new AccountPublicKeys(env.keys.publicKeys('investorB'));
  try {
    return await createSettlement({
      legs: [
        {
          amount: DEMO_AMOUNTS.transfer,
          senderPublicKeys: sender,
          receiverPublicKeys: receiver,
          assetState: state,
        },
      ],
      memo: DEMO_MEMO,
      polkadotApi: env.api,
      dart: env.keys.keyless(),
      submitTransaction: env.submitter('issuer'),
    });
  } finally {
    sender.free();
    receiver.free();
    state.free();
  }
}

/**
 * "Run another transfer": forgets the walked transfer, and issues to Investor A again first
 * when its saved balance is below the amount.
 * @returns true when it issued again
 */
export async function startAnotherTransfer(env: DemoEnv): Promise<boolean> {
  const { assetId } = walkIds(env);
  await assertSameChain(env);
  env.saveRecord({ ...recordOf(env), settlementId: null });
  if (savedBalance(env, 'investorA', assetId) >= DEMO_AMOUNTS.transfer) {
    return false;
  }
  const result = await issue(env, assetId);
  env.saveRecord({ ...recordOf(env), issuanceId: result.settlementId });
  return true;
}
