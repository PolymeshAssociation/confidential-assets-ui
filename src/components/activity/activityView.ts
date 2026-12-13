/**
 * What the Activity section of an asset says: row titles, amounts, and how the rebuilt list
 * compares with the state saved on this device. Pure.
 */

import type {
  ActivityDirection,
  ActivityRow,
  HistoryEnd,
} from '@/services/confidential/accountHistory';
import type {
  ChainCall,
  ChainRecord,
  StateUpdateKind,
} from '@/services/confidential/chainRecord';
import {
  chainCallOfTag,
  recordFromIndexerUpdate,
} from '@/services/confidential/chainRecord';
import { formatCount } from '@/utils/formatText';
import { formatAmount } from '@/utils/tokenAmount';

const TITLES: Record<string, string> = {
  AccountAssetRegistration: 'Registered',
  AssetMinting: 'Minted',
  SenderAffirmation: 'Sent (affirmed)',
  ReceiverAffirmation: 'Incoming (affirmed)',
  ReceiverClaim: 'Received (claimed)',
  InstantSenderAffirmation: 'Sent and settled',
  InstantReceiverAffirmation: 'Received and settled',
  SenderUpdateCounter: 'Finished sending',
  SenderRevertAffirmation: 'Took back amount',
  ReceiverRevertAffirmation: 'Released affirmation',
};

export function rowTitle(kind: string): string {
  return TITLES[kind] ?? kind;
}

/** "+1,000.5", "−3" or "–" (no amount). */
export function signedAmount(
  amount: string | null,
  direction: ActivityDirection,
  decimals: number,
): string {
  if (amount === null) return '–';
  const formatted = formatAmount(amount, decimals);
  if (direction === 'in') return `+${formatted}`;
  if (direction === 'out') return `−${formatted}`;
  return formatted;
}

export type WalkComparison =
  | 'no-local-state'
  | 'matches'
  | 'indexer-behind'
  | 'local-pending'
  | 'differs'
  | 'stopped'
  | 'more';

export interface ComparisonView {
  result: WalkComparison;
  line: string;
}

/** Why a walk stopped at an update, by the code it stopped with. */
const STOP_REASONS: Record<string, string> = {
  NotTheChainsCommitment:
    'the commitment the indexer gives for it is not the one the chain stored at that leaf',
  NotOnChain: 'the chain has no leaf at the index the indexer gives for it',
  CommitmentMismatch:
    "applied with the indexer's data, it doesn't lead to the commitment the chain stored",
  NotAParty: 'this key cannot decrypt its leg',
  UnknownTransitionKind: "this app doesn't know its kind",
  MissingAmount: 'the indexer gives no amount for this mint',
  DecodeFailed: "its leg's bytes could not be read",
};

/**
 * How the rebuilt list ends compared with the state saved on this device. The saved state is
 * never changed here.
 */
export function compareWalkToLocal({
  walkCommitment,
  end,
  local,
  indexerLevel,
  blocksBehind,
}: {
  walkCommitment: string;
  end: HistoryEnd;
  /** The saved state's commitment and whether it has a pending update; `null` for none. */
  local: { commitment: string; hasPending: boolean } | null;
  indexerLevel: 'synced' | 'behind' | 'far-behind';
  blocksBehind: number;
}): ComparisonView {
  if (typeof end === 'object') {
    return {
      result: 'stopped',
      line: `The list stops at update ${end.atUpdateId}: ${STOP_REASONS[end.stopped] ?? 'it could not be applied'} (${end.stopped}).`,
    };
  }
  if (!local) {
    return {
      result: 'no-local-state',
      line: 'This device has no saved state for this asset. The list is rebuilt from your key and public data.',
    };
  }
  if (end === 'more') {
    return {
      result: 'more',
      line: 'More updates follow: load more to reach the latest.',
    };
  }
  if (walkCommitment.toLowerCase() === local.commitment.toLowerCase()) {
    return {
      result: 'matches',
      line: 'Complete: this list ends at the state saved on this device.',
    };
  }
  if (indexerLevel !== 'synced') {
    return {
      result: 'indexer-behind',
      line: `The indexer is ${formatCount(blocksBehind)} blocks behind, so the newest updates may be missing.`,
    };
  }
  if (local.hasPending) {
    return {
      result: 'local-pending',
      line: "The saved state has an update whose outcome isn't known yet.",
    };
  }
  return {
    result: 'differs',
    line: 'This list ends at a different state than the one saved on this device. Check the saved state against the chain.',
  };
}

export const REGISTRATION_MISMATCH_TEXT =
  "This account's registration for the asset can't be re-derived from this key (it was registered with another identity or counter), so its activity can't be listed.";

export const NOT_REGISTERED_TEXT =
  'The chain has no registration of this account for the asset yet. If you registered just now, try again once the block is finalized.';

export const REGISTRATION_TOO_FAR_TEXT =
  "This account's registration is further back in the chain's account leaves than this app reads, so its activity can't be listed here.";

const UPDATE_KINDS = new Set<string>([
  'AccountAssetRegistration',
  'AssetMinting',
  'SenderAffirmation',
  'ReceiverAffirmation',
  'SenderUpdateCounter',
  'ReceiverClaim',
  'SenderRevertAffirmation',
  'ReceiverRevertAffirmation',
  'InstantSenderAffirmation',
  'InstantReceiverAffirmation',
]);

/** The indexer's call name (`execute_instant_settlement` or camel case) as a `ChainCall`. */
function chainCallOf(call: string | null): ChainCall | undefined {
  if (!call) return undefined;
  const method = call.split('.').pop()!;
  const camel = method.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
  return chainCallOfTag(`confidentialAssets.${camel}`) ?? undefined;
}

/**
 * The public record of an activity row, for the shared "What the chain sees" view: no signer,
 * no fee and no proof side (an indexer row). Null for a kind this build does not know.
 */
export function activityRecord(row: ActivityRow): ChainRecord | null {
  if (!UPDATE_KINDS.has(row.kind)) return null;
  return recordFromIndexerUpdate({
    kind: row.kind as StateUpdateKind,
    blockNumber: row.block,
    final: row.final,
    extrinsicHash: row.extrinsicHash,
    leafIndex: row.public.leafIndex,
    commitment: row.public.commitment,
    nullifier: row.public.nullifier,
    legRef: row.leg
      ? { settlementId: row.leg.settlementId, legId: row.leg.legId }
      : null,
    call: chainCallOf(row.call),
    amount: row.public.mintAmount ?? undefined,
  });
}

/**
 * An indexer row has no proof side: the history walk's check of each update against the
 * commitment the chain stored (`walkAccountHistory`) is what stands for the match.
 */
export const INDEXER_MATCH_TEXT =
  'Applied to your account state on this device and checked against the commitment the chain stored.';
