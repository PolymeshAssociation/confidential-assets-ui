/**
 * The guided demo's words. Every privacy sentence of the demo (D1–D12) lives here and nowhere
 * else. Sources: the chain's public storage and events, the chain tests (`chainRecord`,
 * `settlement`, `demoScript`), and the observer view's wording (`observerCopy.ts`), reused where
 * it says the same thing. DRAFT: the wording is awaiting approval.
 */

import type { RoleKind } from '@/services/confidential/roleClaims';
import { formatCount } from '@/utils/formatText';
import { formatAmount } from '@/utils/tokenAmount';
import type { DemoRole } from '../devSigner';
import type { RoleLine, SetupStep, StopReason } from './plan';
import { DEMO_ASSET } from './runner';
import type { WalkStep, WalkStopCode } from './walk';

export const ACTOR_NAME: Record<DemoRole, string> = {
  issuer: 'Issuer',
  auditor: 'Auditor',
  mediator: 'Mediator',
  investorA: 'Investor A',
  investorB: 'Investor B',
};

export const DEMO_COPY = {
  title: 'Guided demo',
  /** D1. */
  intro:
    'Five scripted actors run one transfer on your local development chain. You look at it three ways: as an observer with no key, as the asset’s auditor, and as a party.',
  /** D2, the banner. */
  banner:
    'The demo signs with development accounts derived from the public development phrase, and its confidential keys come from public recovery phrases. They work only on a local development chain. Your wallet is not used. Never use these keys on another network.',
  /** D3, S5. */
  createAsset:
    'Creating an asset is public: its name, symbol, issuer identity, and auditor and mediator keys.',
  /** D4, S6. */
  registerAsset:
    'Registering an account for an asset is public: the chain records the account, its identity and the asset. It records no balance.',
  /** D5, S7. */
  mint: 'Minting is public: the amount, the issuer’s account and the new total supply. The issuer’s balance after the mint is not.',
  /** D6, S8. */
  issue:
    'One transaction carried the transfer and every party’s proof. An instant settlement needs no separate affirm, claim or update step.',
  /** D7, W1. */
  createTransfer:
    'The issuer’s account submits this transfer and is not part of it. The account that signs and pays the fee is public and need not be a party.',
  /** D9, W3. */
  auditor:
    'The issuer named this auditor when it created the asset, so every leg of the asset is also encrypted for the auditor’s key. A key the asset does not name can’t read the leg.',
  /** D10, W4. */
  senderAffirmed:
    'Investor A proved that the leg is the one A agreed to and that A’s balance covers it, without revealing either. The chain recorded a nullifier and a new commitment. It did not record the amount or the balance.',
  /** D11, W8. */
  finished:
    'The transfer is finished. An observer saw each transaction, who signed it and when. An observer did not see an amount, an asset or a balance.',
  /** D12, S3. */
  sharedPhrase:
    'Investor A and Investor B are accounts 0 and 1 of one recovery phrase.',

  // Not privacy sentences: the demo's controls and states.
  setStage: 'Set the stage',
  followTransfer: 'Follow one transfer',
  stageReady: 'The stage is set.',
  chainReset: 'The development chain was reset. The demo starts over.',
  otherTab: 'The demo is running in another tab.',
  retry: 'Retry step',
  runAnother: 'Run another transfer',
  reset: 'Reset the demo',
  resetConfirm:
    'This deletes the demo’s five keys from this browser, their saved balances and transfer records, and the demo’s record. It sends nothing; what the demo made on the chain stays.',
  backToGuide: 'Back to the guide',
  noRoles: 'This chain has no role requirements, so the demo grants no claims.',
} as const;

/** D8, W2. */
export function observerLook(legBytes: number | null): string {
  const size =
    legBytes === null ? 'one leg' : `one leg of ${formatCount(legBytes)} bytes`;
  return `You can see that a transfer exists, that it has ${size}, its memo, and that nobody has affirmed. You can’t see the asset, the amount, the sender or the receiver.`;
}

export const SETUP_TITLES: Record<SetupStep, string> = {
  S1: 'Give the five actors an identity and POLYX for fees',
  S2: 'Grant the role claims this chain requires',
  S3: 'Add the five confidential keys to this browser',
  S4: 'Register each confidential account to its identity',
  S5: 'Create the asset Demo Bond (DBOND)',
  S6: 'Register the issuer and both investors for the asset',
  S7: 'Mint 10,000.00 DBOND to the issuer',
  S8: 'Issue 500.00 DBOND to Investor A',
};

/** The privacy sentence shown under a setup step, if it has one. */
export const SETUP_NOTES: Partial<Record<SetupStep, string>> = {
  S3: DEMO_COPY.sharedPhrase,
  S5: DEMO_COPY.createAsset,
  S6: DEMO_COPY.registerAsset,
  S7: DEMO_COPY.mint,
  S8: DEMO_COPY.issue,
};

export const WALK_TITLES: Record<WalkStep, string> = {
  W1: 'Create the transfer',
  W2: 'Look as an observer',
  W3: 'Look as the auditor',
  W4: 'Investor A affirms',
  W5: 'Investor B looks, then affirms',
  W6: 'The mediator looks, then accepts',
  W7: 'Finish: Investor B claims, Investor A updates its counter',
  W8: 'Compare the three views',
};

/** The action button of a walk step. */
export const WALK_ACTIONS: Record<WalkStep, string> = {
  W1: 'Create the transfer',
  W2: 'Open the observer view',
  W3: 'Unlock the auditor’s key',
  W4: 'Affirm as Investor A',
  W5: 'Affirm as Investor B',
  W6: 'Accept as the mediator',
  W7: 'Claim and update',
  W8: 'Show the comparison',
};

export const STOP_SENTENCES: Record<StopReason, string> = {
  'no-alice-signer':
    'The demo needs the development account Alice to give its actors identities and claims, and it is not available here.',
  'claim-unavailable':
    'This chain requires a claim the development account Alice can’t issue. The guided demo needs a chain started with `--dev`.',
  'keys-under-other-identity':
    'This chain already has the demo’s keys under another identity.',
};

/** Why a walk step stopped (`WalkStopped.code`). */
export const WALK_STOP_SENTENCES: Record<WalkStopCode, string> = {
  ChainReset: DEMO_COPY.chainReset,
  TransferMissing:
    'The chain has no transfer with the ID the demo recorded. Run another transfer to start the walk again.',
  StepNotDone:
    'The chain does not show this step done, so the walk stays here. The transfer may have been rejected: run another transfer to start again.',
};

const ROLE_NAME: Record<RoleKind, string> = {
  AssetCreator: 'AssetCreator',
  Auditor: 'Auditor',
  Mediator: 'Mediator',
};

/** The line of `RoleLine` for one role. */
export function roleLineText(line: RoleLine): string {
  const role = ROLE_NAME[line.role];
  switch (line.kind) {
    case 'not-required':
      return `This chain requires no claim for ${role}. Nothing to grant.`;
    case 'held':
      return `The ${ACTOR_NAME[line.actor]} holds the ${role} claim this chain requires.`;
    case 'to-grant':
      return `Alice, this chain’s trusted issuer, grants ${role} to the ${ACTOR_NAME[line.actor]}.`;
    case 'cannot':
      return `This chain requires a claim for ${role} that the development account Alice can’t issue. The guided demo needs a chain started with \`--dev\`.`;
  }
}

/** Every privacy sentence of the demo, for the wording test and the report. */
export function demoPrivacySentences(): string[] {
  return [
    DEMO_COPY.intro,
    DEMO_COPY.banner,
    DEMO_COPY.createAsset,
    DEMO_COPY.registerAsset,
    DEMO_COPY.mint,
    DEMO_COPY.issue,
    DEMO_COPY.createTransfer,
    observerLook(1234),
    DEMO_COPY.auditor,
    DEMO_COPY.senderAffirmed,
    DEMO_COPY.finished,
    DEMO_COPY.sharedPhrase,
  ];
}

/** An amount of the demo asset with both decimals ("125.00"). */
export function demoAmount(raw: bigint): string {
  const [whole, fraction = ''] = formatAmount(raw, DEMO_ASSET.decimals).split(
    '.',
  );
  return `${whole}.${fraction.padEnd(DEMO_ASSET.decimals, '0')}`;
}
