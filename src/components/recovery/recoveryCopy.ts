/**
 * User copy for state recovery (`RecoveryModal`): what each step read, who was asked, and what
 * it tells. Pure, so every case is unit-tested. The privacy sentences describe the queries in
 * `stateRecovery.ts`, `updateSource.ts`, `chainUpdateSource.ts` and `chainLegScan.ts`: if a
 * query changes, change the sentence.
 */

import type { ChainRowItem } from '@/components/chain/ChainRows';
import { LEAF_SCAN_MAX } from '@/services/confidential/accountLeafLookup';
import type {
  IncompleteReason,
  LocalRelation,
} from '@/services/confidential/stateRecovery';
import { formatCount, plural } from '@/utils/formatText';
import { recoveryHandedOver } from '../settlement/draftCopy';

export type RecoveryMode = 'recover' | 'verify';

/** A finding as the hook keeps it: plain values only. */
export type FindingView =
  | { kind: 'not-registered' }
  | { kind: 'registration-mismatch' }
  | { kind: 'registration-too-far' }
  | {
      kind: 'incomplete';
      reason: IncompleteReason;
      detail?: string;
      pruned?: { oldestStateBlock: number; missingLeaves: string };
      replayed: number;
    }
  | {
      kind: 'found';
      relation: LocalRelation;
      behindBy?: number;
      replayed: number;
      replayedFrom: { indexer: number; chain: number };
      sourcesUsed: ('indexer' | 'chain')[];
      finalizedBlock: number;
      startedFrom: 'registration' | 'local';
      startLeafIndex: string;
      commitment: string;
      nullifier: string;
      leafIndex: string;
      /** Decimal string, in the smallest unit. */
      balance: string;
    };

export type ApplyView =
  | { kind: 'saved' }
  | { kind: 'kept' }
  | { kind: 'needs-confirmation'; danger: boolean }
  | { kind: 'changed-meanwhile' }
  | { kind: 'in-use' };

/** `history-pruned`: the leaf count is the account tree's, not this account's changes. */
export function prunedMessage(
  pruned: { oldestStateBlock: number; missingLeaves: string } | undefined,
): string {
  const block = pruned ? `#${pruned.oldestStateBlock}` : 'a recent block';
  const among =
    pruned && pruned.missingLeaves !== '0'
      ? `The next change to this state is among the ${pruned.missingLeaves} leaves the account tree gained before then.`
      : 'The next change to this state is older than that.';
  return `This node no longer holds the chain's history before block ${block}. ${among} Connect to a node that keeps history (an archive node) or use an indexer.`;
}

export const RECOVERY_TITLE: Record<RecoveryMode, string> = {
  recover: 'Recover balances',
  verify: 'Verify state',
};

export const RECOVERY_INTRO: Record<RecoveryMode, string> = {
  recover:
    'Your balance is not stored on the chain. The chain stores a commitment to it, and a public record of each change. Your key can recompute every one of those commitments, so this browser can rebuild the state and check it step by step.',
  verify:
    'This rebuilds each state from your key and the chain, from its registration, and compares it with the one saved on this device. Nothing is changed.',
};

export const CHAIN_ONLY_SWITCH = 'Use the chain only (slower)';

/** The source line: which source finds the updates, and who checks them. */
export function sourceLines(input: {
  indexerReady: boolean;
  chainOnly: boolean;
  blocksBehind?: number;
}): string[] {
  if (!input.indexerReady || input.chainOnly) {
    return [
      input.indexerReady
        ? "Chain only: reading the chain's public events directly. Slower."
        : "No indexer: reading the chain's public events directly. Slower.",
    ];
  }
  const lines = [
    'Using the indexer to find your updates, and the chain to check each one.',
  ];
  if (input.blocksBehind !== undefined && input.blocksBehind > 2) {
    lines.push(
      `The indexer is ${formatCount(input.blocksBehind)} blocks behind; the chain fills in the rest.`,
    );
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------
// What was read: one caption per step
// ---------------------------------------------------------------------------------------------

export const readRegistration = (leaf: string) =>
  `Read from the chain: this account's registration for the asset, and the identity it is linked to. Leaf #${leaf} holds the commitment your key derives.`;
export const readLocalStart = (leaf: string) =>
  `Read from the chain: leaf #${leaf}, which holds the commitment of the state saved on this device. Only the changes after it are needed.`;
export const READ_INDEXER =
  "To find your updates, this browser asks the indexer for groups of updates by the first two bytes of their nullifier, never for a nullifier itself. Whoever runs the indexer can see which groups were asked for; taken in sequence, they can let the operator link this account's updates to each other.";
export const INDEXER_NOT_TOLD_KEY =
  "The indexer is not sent this account's key.";
export const READ_CHAIN_EVENTS =
  "Without the indexer, this browser reads the public events of every block in which any account's state changed after this state's starting leaf, and picks out yours here.";
export const READ_LEGS =
  'For each transfer you took part in, the encrypted leg is read to decrypt its amount here. With the chain only, the node sees which legs are read, as it does when you open a transfer.';
export const EACH_ROW_CHECKED =
  'Each update is applied only if the commitment it leads to is the one the chain stored at that leaf. A wrong amount, from the indexer or anywhere else, would not match.';
export const finalCheck = (block: number, leaf: string) =>
  `As of finalized block #${block}, the chain has not recorded this state's nullifier, and leaf #${leaf} holds its commitment. So this is the account's current state.`;
export const NODE_SEES =
  "The node you are connected to sees this account's key (to list its registrations) and is asked for the leaf of each of this account's updates, to check it. Its operator can link the key to those updates, with or without the indexer. Spent checks send only the first two bytes of a nullifier and download the whole group.";

/** The four lines of a finished asset, and their captions. */
export interface StepLine {
  text: string;
  captions: string[];
}

export function registrationLine(
  f: Extract<FindingView, { kind: 'found' }>,
): StepLine {
  return f.startedFrom === 'local'
    ? {
        text: `Starting from the state saved on this device (leaf #${f.startLeafIndex}).`,
        captions: [readLocalStart(f.startLeafIndex)],
      }
    : {
        text: `Leaf #${f.startLeafIndex} holds the commitment your key derives.`,
        captions: [readRegistration(f.startLeafIndex)],
      };
}

export const NO_SOURCE_ASKED =
  'The check below showed this state is already the current one, so no source was asked for updates.';
export const NO_UPDATES =
  'No updates to replay: the chain has recorded no change since this starting state.';

export function updatesLine(input: {
  replayed: number;
  replayedFrom: { indexer: number; chain: number };
  sourcesUsed: readonly ('indexer' | 'chain')[];
}): StepLine {
  const { replayed, replayedFrom, sourcesUsed } = input;
  const usedIndexer = sourcesUsed.includes('indexer');
  const usedChain = sourcesUsed.includes('chain');
  const parts: string[] = [];
  if (usedIndexer)
    parts.push(`${formatCount(replayedFrom.indexer)} from the indexer`);
  if (usedChain)
    parts.push(`${formatCount(replayedFrom.chain)} from the chain`);
  const captions: string[] = [];
  if (usedIndexer) captions.push(READ_INDEXER, INDEXER_NOT_TOLD_KEY);
  if (usedChain) captions.push(READ_CHAIN_EVENTS);
  if (replayed === 0) {
    // Recovery asks a source only when the start state is spent at F; a source asked and
    // nothing replayed still shows what it was asked.
    return {
      text: NO_UPDATES,
      captions: captions.length > 0 ? captions : [NO_SOURCE_ASKED],
    };
  }
  captions.push(READ_LEGS, EACH_ROW_CHECKED);
  return {
    text: `${plural(replayed, 'update')} replayed (${parts.join(', ')}). ${replayed === 1 ? 'It' : 'Each one'} produced the commitment the chain stored.`,
    captions,
  };
}

export function checkLine(
  f: Extract<FindingView, { kind: 'found' }>,
): StepLine {
  return {
    text: `As of finalized block #${f.finalizedBlock}: the nullifier is not spent, and leaf #${f.leafIndex} is this state's commitment.`,
    captions: [finalCheck(f.finalizedBlock, f.leafIndex), NODE_SEES],
  };
}

// ---------------------------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------------------------

export type ResultTone = 'green' | 'yellow' | 'red' | 'gray';

export interface ResultCopy {
  /** Short label (the table's "Shown as"). */
  label: string;
  message: string;
  tone: ResultTone;
  /** Offer Recover (verify mode, a state that recovery would change). */
  offerRecover?: boolean;
  /** Offer Replace (a confirmation is needed). */
  confirm?: { danger: boolean; text: string };
  /** Offer Continue. */
  resumable?: boolean;
}

export const recoveredSaved = (balance: string) =>
  `Recovered. Balance: ${balance}. This state is now saved on this device.`;
export const VERIFIED =
  'Verified. The state saved on this device is the one the chain holds.';
export const VERIFIED_PENDING =
  'Verified. One update from this device is still waiting for its outcome and is left as it is.';
export const stateBehind = (n: number) =>
  `The state saved on this device is ${plural(n, 'update')} behind the chain.`;
export const replacedStateBehind = (n: number) =>
  `The state it replaced was ${plural(n, 'update')} behind the chain.`;
export const CONFIRM_HELD =
  'This device still holds an update for this asset whose outcome it never learned. The chain shows another update spent that state, so the held update can no longer be included. Recovering replaces the saved state and drops the held update.';
export const CONFIRM_DANGER =
  "The state saved on this device is not one that recovery found on the chain's path for this account. It may be newer than the finalized chain, or belong to another network. Replacing it cannot be undone. Replace it only if you are sure this device's state is wrong.";
export const CHANGED_MEANWHILE =
  'The saved state changed while recovery ran, so nothing was written. Run it again.';
export const IN_USE =
  'An action is using this state right now, so nothing was written. Run it again once it has finished.';
export const NO_LOCAL_STATE = 'No state on this device.';
export const UNUSABLE_LOCAL_STATE = "Saved state can't be read.";
export const OFF_PATH =
  "This device's state is not on the path recovery found.";

const RELATION_LABEL: Record<LocalRelation, string> = {
  none: 'No state on this device',
  unusable: "Saved state can't be read",
  same: 'Verified',
  'same-with-pending': 'Verified; one update still pending',
  behind: 'Behind the chain',
  'behind-with-held': 'Behind the chain',
  'ahead-or-foreign': 'Not on the path',
};

export function foundResult(
  f: Extract<FindingView, { kind: 'found' }>,
  apply: ApplyView | undefined,
  mode: RecoveryMode,
  /** The recovered balance, formatted with the asset's decimals. */
  balance: string,
  /** The held update is a proof handed to this submitter (name or address), not sent here. */
  handedOverTo?: string,
): ResultCopy {
  const label = RELATION_LABEL[f.relation];
  const held =
    handedOverTo !== undefined
      ? recoveryHandedOver(handedOverTo)
      : CONFIRM_HELD;
  const behind = stateBehind(f.behindBy ?? 0);
  if (apply?.kind === 'saved') {
    const wasBehind =
      (f.relation === 'behind' || f.relation === 'behind-with-held') &&
      (f.behindBy ?? 0) > 0;
    return {
      label: 'Recovered',
      message: wasBehind
        ? `${recoveredSaved(balance)} ${replacedStateBehind(f.behindBy ?? 0)}`
        : recoveredSaved(balance),
      tone: 'green',
    };
  }
  if (apply?.kind === 'changed-meanwhile') {
    return { label, message: CHANGED_MEANWHILE, tone: 'yellow' };
  }
  if (apply?.kind === 'in-use') {
    return { label, message: IN_USE, tone: 'yellow' };
  }
  switch (f.relation) {
    case 'same':
      return { label, message: VERIFIED, tone: 'green' };
    case 'same-with-pending':
      return { label, message: VERIFIED_PENDING, tone: 'green' };
    case 'none':
      return {
        label,
        message: NO_LOCAL_STATE,
        tone: 'yellow',
        offerRecover: mode === 'verify',
      };
    case 'unusable':
      return {
        label,
        message: UNUSABLE_LOCAL_STATE,
        tone: 'yellow',
        offerRecover: mode === 'verify',
      };
    case 'behind':
      return {
        label,
        message: behind,
        tone: 'yellow',
        offerRecover: mode === 'verify',
      };
    case 'behind-with-held':
      return mode === 'verify'
        ? {
            label,
            message: `${behind} ${held}`,
            tone: 'yellow',
            offerRecover: true,
          }
        : {
            label,
            message: behind,
            tone: 'yellow',
            confirm: { danger: false, text: held },
          };
    case 'ahead-or-foreign':
      return mode === 'verify'
        ? { label, message: OFF_PATH, tone: 'red' }
        : {
            label,
            message: OFF_PATH,
            tone: 'red',
            confirm: { danger: true, text: CONFIRM_DANGER },
          };
  }
}

const BUDGET_WHAT: Partial<Record<IncompleteReason, string>> = {
  'read-budget': 'more than 60,000 reads of the node',
  'update-budget': 'more than 16,384 updates',
  'too-many-leaves':
    'more than 4,096 account changes on the chain since the start',
};

export function notFoundResult(
  f: Exclude<FindingView, { kind: 'found' }>,
): ResultCopy {
  switch (f.kind) {
    case 'not-registered':
      return {
        label: 'Not registered',
        message: 'The chain has no registration of this account for the asset.',
        tone: 'gray',
      };
    case 'registration-mismatch':
      return {
        label: 'Could not verify',
        message:
          "This account's registration can't be re-derived from this key (it was registered with another identity or counter), so its state can't be recovered here.",
        tone: 'red',
      };
    case 'registration-too-far':
      return {
        label: 'Could not verify',
        message: `This account's registration is further back in the chain's account leaves than this app reads (${formatCount(LEAF_SCAN_MAX)}), so recovery can't start from it.`,
        tone: 'red',
      };
    case 'incomplete':
      switch (f.reason) {
        case 'history-pruned':
          return {
            label: 'Could not finish',
            message: prunedMessage(f.pruned),
            tone: 'red',
          };
        case 'no-update-found':
          return {
            label: 'Could not finish',
            message:
              'The chain shows this state was spent, but no record of that change could be found. Nothing was saved.',
            tone: 'red',
          };
        case 'row-refused':
          return {
            label: 'Could not finish',
            message: `Recovery stopped at an update that does not lead to the commitment the chain stored (${f.detail ?? 'unknown'}). Nothing was saved.`,
            tone: 'red',
          };
        case 'locked':
          return {
            label: 'Stopped',
            message:
              'The account locked before recovery finished. Progress is kept: continue to enter the password again.',
            tone: 'yellow',
            resumable: true,
          };
        case 'too-many-leaves':
          return {
            label: 'Could not finish',
            message: `This is taking more reading than one run allows (${BUDGET_WHAT[f.reason]}). An indexer is needed for a history this long.`,
            tone: 'yellow',
          };
        case 'read-budget':
        case 'update-budget':
          return {
            label: 'Paused',
            message: `This is taking more reading than one run allows (${BUDGET_WHAT[f.reason]}). Progress is kept while this dialog is open.`,
            tone: 'yellow',
            resumable: true,
          };
      }
  }
}

// ---------------------------------------------------------------------------------------------
// "What the chain sees" and the transfers line
// ---------------------------------------------------------------------------------------------

export function recoveredChainRows(
  f: Extract<FindingView, { kind: 'found' }>,
): ChainRowItem[] {
  return [
    { label: 'Commitment', value: f.commitment, mono: true },
    { label: 'Leaf index', value: f.leafIndex },
    { label: 'Nullifier', value: f.nullifier, mono: true },
    {
      label: 'Nullifier on chain',
      value: `Not spent (block #${f.finalizedBlock})`,
    },
    {
      label: 'Asked of the node (first 2 bytes)',
      value: f.nullifier.slice(0, 6),
      mono: true,
    },
  ];
}

export interface TransfersView {
  scanned: number;
  mine: number;
  chainOnly: boolean;
  complete: boolean;
  /**
   * Set when the indexer scan resumed from an earlier one on this device: `scanned` and `mine`
   * count only the new legs, and this is every leg of yours the device now lists.
   */
  known?: number;
}

export function transfersLines(t: TransfersView): string[] {
  const yours = `${plural(t.mine, 'is', 'are')} yours`;
  const lines = [
    t.known === undefined
      ? `Checked ${plural(t.scanned, 'open transfer leg')} with your key, without decrypting amounts; ${yours}. Open them on the Transfers page.`
      : `Checked ${plural(t.scanned, 'new open transfer leg')} since this device's last scan, with your key and without decrypting amounts; ${yours}. This device now lists ${plural(t.known, 'leg')} of yours: open them on the Transfers page.`,
  ];
  if (t.chainOnly) {
    lines.push(
      'Read from the chain: every open transfer leg, the same request for every user.',
    );
  }
  if (!t.complete) {
    lines.push(
      'There are more open transfer legs than this scan reads (5,000): some of yours may not be listed.',
    );
  }
  return lines;
}

/** The progress line while an asset runs. */
export function progressLine(p: {
  step?: 'registration' | 'replay' | 'chain-index' | 'checks' | 'done';
  source?: 'indexer' | 'chain';
  replayed: number;
  blocksRead?: number;
  blocksKnown?: number;
}): string {
  switch (p.step) {
    case 'registration':
      return 'Finding where to start…';
    case 'replay':
      return `Replaying updates from the ${p.source === 'chain' ? 'chain' : 'indexer'}: ${formatCount(p.replayed)} so far…`;
    case 'chain-index':
      return `Reading the chain: ${formatCount(p.blocksRead ?? 0)} of ${formatCount(p.blocksKnown ?? 0)} blocks with account changes…`;
    case 'checks':
      return 'Checking the result against the chain…';
    default:
      return 'Waiting…';
  }
}

/** Tooltip of the "Recover" action. */
export const RECOVER_TOOLTIP =
  "Rebuilds this asset's state from your key and the chain, checks it, and saves it. No transaction is sent.";
