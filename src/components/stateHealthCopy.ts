/**
 * User copy for a saved state's health: the badge, the message shown in place, and the "what the
 * chain sees" rows. Pure, so every case is unit-tested.
 */

import { LEAF_SCAN_MAX } from '@/services/confidential/accountLeafLookup';
import {
  OUTCOME_PENDING_MESSAGE,
  STALE_STATE_MESSAGE,
} from '@/services/confidential/stateErrors';
import type { StateHealthView } from '@/services/confidential/stateHealth';
import type { AccountStateStatus } from '@/types/asset';
import { formatCount, plural } from '@/utils/formatText';
import { handedOverRow } from './settlement/draftCopy';

export interface StateHealthCopy {
  /** Badge text; undefined for a healthy state. */
  badge?: 'Outcome unknown' | 'Resync needed' | 'Proof handed over';
  color: 'yellow' | 'red' | 'green' | 'gray';
  /** One or two sentences, shown in place. */
  message: string;
  /** "What the chain sees": label/value rows. Values are full hex; the panel truncates. */
  chainRows: { label: string; value: string; mono?: boolean }[];
  /** One sentence under the rows. */
  chainNote: string;
}

/** A proof handed over for someone else's bundle, as the row shows it (already formatted). */
export interface HandedOverCopy {
  /** The submitter's wallet name, else its address. */
  submitter: string;
  ref: string;
  /** "14:05, 13 Dec" style; null when unknown. */
  time: string | null;
}

/** What the device read from the saved state, for the rows before any chain check. */
export interface StoredStateHashes {
  nullifier?: string;
  commitment?: string;
  pendingCommitment?: string;
}

export const CHAIN_NOTE =
  'This is all the chain holds for this balance: a commitment, and a nullifier once that commitment is spent. Neither shows the balance. This device keeps both in its saved state, which is how it can tell what happened to a transaction it lost track of. The check downloads a whole bucket of nullifiers (those sharing the first two bytes), so the node sees only that 2-byte prefix, not yours.';

/** "about 3 minutes", or "less than a minute". */
export function etaText(
  fromBlock: number,
  toBlock: number,
  blockTimeMs: number,
): string {
  const minutes = Math.ceil(((toBlock - fromBlock) * blockTimeMs) / 60_000);
  if (minutes < 1) return 'less than a minute';
  return `about ${plural(minutes, 'minute')}`;
}

function chainRows(
  health: StateHealthView | undefined,
  stored: StoredStateHashes | undefined,
): StateHealthCopy['chainRows'] {
  const sight = health?.sight;
  const nullifier = sight?.nullifier ?? stored?.nullifier;
  const commitment = sight?.commitment ?? stored?.commitment;
  const pendingCommitment =
    sight?.pendingCommitment ?? stored?.pendingCommitment;
  const rows: StateHealthCopy['chainRows'] = [];
  if (nullifier) {
    rows.push({ label: 'Nullifier', value: nullifier, mono: true });
    rows.push({
      label: 'Nullifier on chain',
      value: sight
        ? `${sight.nullifierSpent ? 'Spent' : 'Not spent'} (finalized block #${sight.checkedAtBlock})`
        : 'Not checked yet',
    });
    rows.push({
      label: 'Asked of the node (first 2 bytes)',
      value: nullifier.slice(0, 6),
      mono: true,
    });
  }
  if (commitment) {
    rows.push({ label: 'Commitment', value: commitment, mono: true });
  }
  if (pendingCommitment) {
    rows.push({
      label: 'Next commitment',
      value: pendingCommitment,
      mono: true,
    });
    rows.push({
      label: 'Next commitment on chain',
      value: !sight
        ? 'Not checked yet'
        : sight.pendingLeafIndex !== undefined
          ? `Leaf ${sight.pendingLeafIndex}`
          : 'Not a leaf yet',
    });
  }
  return rows;
}

/**
 * The copy for a saved state, from its stored status and its last chain check.
 * @param blockTimeMs the chain's expected block time, for the ETA of an era end
 * @param stored the saved state's own hashes, shown until the first check
 * @param handedOver set when the pending update's proof was given to another submitter
 */
export function stateHealthCopy(
  status: AccountStateStatus,
  health: StateHealthView | undefined,
  blockTimeMs: number,
  stored?: StoredStateHashes,
  handedOver?: HandedOverCopy,
): StateHealthCopy {
  const rows = chainRows(health, stored);
  const copy = (
    message: string,
    color: StateHealthCopy['color'],
    badge?: StateHealthCopy['badge'],
  ): StateHealthCopy => ({
    ...(badge ? { badge } : {}),
    color,
    message,
    chainRows: rows,
    chainNote: CHAIN_NOTE,
  });
  const storedBadge: StateHealthCopy['badge'] =
    status === 'stale'
      ? 'Resync needed'
      : status === 'pendingUnknown'
        ? 'Outcome unknown'
        : undefined;

  if (health?.status === 'unchecked') {
    return copy(
      `Couldn't check this state against the chain (${health.error ?? 'unknown error'}). It was left as it is.`,
      'gray',
      storedBadge,
    );
  }
  if (health?.status === 'stale' || status === 'stale') {
    return copy(STALE_STATE_MESSAGE, 'red', 'Resync needed');
  }
  if (health?.status === 'pending') {
    const block = health.sight?.checkedAtBlock;
    switch (health.waitingFor) {
      case 'eraEnd':
        if (health.discardAtBlock !== undefined && block !== undefined) {
          return copy(
            `Outcome unknown. Not on chain as of block #${block}. It can still land until block #${health.discardAtBlock} (${etaText(block, health.discardAtBlock, blockTimeMs)}). If it hasn't by then, the pending update is dropped and the balance stays as it was.`,
            'yellow',
            'Outcome unknown',
          );
        }
        return copy(
          `Outcome unknown. This registration is not on chain as of block #${block}. You can register again or remove the saved state.`,
          'yellow',
          'Outcome unknown',
        );
      case 'proofExpiry': {
        if (handedOver) {
          return copy(
            handedOverRow(
              handedOver.submitter,
              handedOver.ref,
              handedOver.time,
            ),
            'yellow',
            'Proof handed over',
          );
        }
        const hours = Math.round((health.proofMaxAgeMs ?? 0) / 3_600_000);
        return copy(
          `Outcome unknown. Not on chain as of block #${block}. This device doesn't know when the transaction expires, so the pending update is kept until its proof expires (up to ${hours} hours after it was built).`,
          'yellow',
          'Outcome unknown',
        );
      }
      case 'scan': {
        // A spent state's new leaf (A3), or a registration's own leaf (B3, nullifier unspent).
        const what = health.sight?.nullifierSpent
          ? 'The chain shows this state was spent, but its new leaf'
          : 'The chain has this registration, but its leaf';
        return copy(
          `${what} is older than the last ${formatCount(LEAF_SCAN_MAX)} leaves this check reads, so this check can't find it, and checking again won't help. Nothing was changed. Recover rebuilds the state from your key and the chain instead.`,
          'yellow',
          'Outcome unknown',
        );
      }
    }
  }
  if (status === 'pendingUnknown' && handedOver) {
    return copy(
      handedOverRow(handedOver.submitter, handedOver.ref, handedOver.time),
      'yellow',
      'Proof handed over',
    );
  }
  if (status === 'pendingUnknown') {
    // Not checked yet (or the last check is older than this flag).
    return copy(OUTCOME_PENDING_MESSAGE, 'yellow', 'Outcome unknown');
  }
  if (health?.status === 'current' && health.sight) {
    return copy(
      `Up to date: the chain has not recorded this state's nullifier as of block #${health.sight.checkedAtBlock}.`,
      'green',
    );
  }
  return copy('Not checked against the chain yet.', 'gray');
}
