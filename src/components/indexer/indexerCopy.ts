/**
 * The words the app uses about the indexer: its status, the note shown in place of a feature
 * it can't serve, and the lines that say what the indexer can and can't see. Pure.
 */

import type { IndexerStatusView } from '@/context/indexer/IndexerContext';
import { MIN_INDEXER_VERSION } from '@/services/indexer/indexerStatus';
import { approxDuration } from '@/utils/formatDuration';
import { formatBlock, plural } from '@/utils/formatText';

export type IndexerFeature = 'browse' | 'scan' | 'activity' | 'observer';

export interface StatusBadgeCopy {
  label: string;
  color: string;
  /** The tooltip; `null` while checking. */
  detail: string | null;
}

const FAR_BEHIND_HINT =
  'Use a transfer ID or an asset ID directly until it catches up.';

/** The badge in the app shell. */
export function statusBadge(status: IndexerStatusView): StatusBadgeCopy {
  switch (status.state) {
    case 'not-configured':
      return {
        label: 'Indexer: off',
        color: 'gray',
        detail:
          'No indexer is set (VITE_SUBQUERY_URL). Balances and transfers work without one. Browsing assets, finding your transfers and activity lists need it.',
      };
    case 'checking':
      return { label: 'Indexer: checking', color: 'gray', detail: null };
    case 'unreachable':
      return {
        label: 'Indexer: unreachable',
        color: 'red',
        detail: `The indexer did not answer (${status.code}). Balances and transfers are not affected.`,
      };
    case 'unsupported':
      switch (status.reason) {
        case 'older':
          return {
            label: 'Indexer: too old',
            color: 'orange',
            detail: `This indexer runs polymesh-subquery ${status.version ?? '(unknown version)'}. Version ${MIN_INDEXER_VERSION} or later is needed; older ones miss confidential data.`,
          };
        case 'wrong-network':
          return {
            label: 'Indexer: other network',
            color: 'orange',
            detail:
              'This indexer follows a different network than the connected node.',
          };
        case 'missing-fields':
          return {
            label: 'Indexer: unsupported',
            color: 'orange',
            detail:
              "This indexer doesn't expose the confidential account updates this app reads.",
          };
      }
      break;
    case 'ready': {
      if (status.level === 'synced') {
        return {
          label: 'Indexer: in sync',
          color: 'teal',
          detail: `polymesh-subquery ${status.version}, at block ${formatBlock(status.lastProcessedHeight)}.`,
        };
      }
      const behind = `About ${approxDuration(status.approxMs)} behind the chain's finalized block. Newer items may be missing.`;
      if (status.level === 'behind') {
        return {
          label: `Indexer: ${plural(status.blocksBehind, 'block')} behind`,
          color: 'yellow',
          detail: behind,
        };
      }
      return {
        label: 'Indexer: far behind',
        color: 'orange',
        detail: `${behind} ${FAR_BEHIND_HINT}`,
      };
    }
  }
  return { label: 'Indexer', color: 'gray', detail: null };
}

const FALLBACK: Record<IndexerFeature, string> = {
  browse: 'You can still register with an asset ID.',
  scan: 'You can still open a transfer by its ID, and transfers you created or opened here stay listed.',
  activity:
    'Your balance comes from the state saved on this device and is not affected.',
  observer:
    'You can still open a transfer by its ID: it is read from the chain.',
};

const FEATURE_TITLE: Record<IndexerFeature, string> = {
  browse: 'Browsing assets needs an indexer',
  scan: 'Finding your transfers needs an indexer',
  activity: 'Activity needs an indexer',
  observer: 'Listing transfers needs an indexer',
};

/** The note shown in place of a feature the indexer can't serve now. */
export function unavailable(
  status: IndexerStatusView,
  feature: IndexerFeature,
): { title: string; body: string; retry: boolean } {
  const badge = statusBadge(status);
  const reason =
    status.state === 'checking'
      ? 'Checking the indexer.'
      : status.state === 'ready'
        ? 'The indexer did not answer this request.'
        : (badge.detail ?? '');
  return {
    title: FEATURE_TITLE[feature],
    body: `${reason} ${FALLBACK[feature]}`.trim(),
    retry: status.state !== 'not-configured',
  };
}

/** The line shown above a working feature while the indexer is behind; `null` when in sync. */
export function lagNote(status: IndexerStatusView): string | null {
  if (status.state !== 'ready' || status.level === 'synced') return null;
  return `The indexer is ${plural(status.blocksBehind, 'block')} behind the chain, so the newest items may be missing.`;
}

/** What each feature's boundary line says: what is public, and what the indexer learns. */
export const BOUNDARY = {
  browse:
    'Everything here is public: anyone can read it from the chain. Total supply is public because minting is. Balances are not: the chain stores only commitments, and only a key holder can read their own.',
  browseNames: 'Names and symbols are not unique. Check the asset ID.',
  scan: "The indexer lists every open transfer leg as encrypted bytes. The leg bytes don't say whose they are, but the signer of each transaction is public, and need not be a party. Your key tests each leg in this browser, without decrypting amounts. The indexer is asked for all of them, so it doesn't learn which are yours.",
  activity:
    'The chain shows that an update happened, its kind, a nullifier and a new commitment. For a transfer it does not show the account, the asset or the amount. The signer of the transaction is public, and need not be a party. This list is rebuilt here from your key. Before a row is shown, the commitment it leads to is checked against the one the chain stored at that leaf, so a wrong amount from the indexer would be rejected.',
  activityLookup:
    "Your registration is read from the chain, so the indexer is not told this account's key. To find your updates this browser asks the indexer for groups of updates by the first two bytes of their nullifier. Whoever runs the indexer can see which groups were asked for; on a small network a group can hold a single update. Taken in sequence, these lookups can let the operator link this account's updates, including its future ones, to each other.",
  finalizedLookup:
    'This asks the indexer for this one transfer by its ID, which tells whoever runs the indexer that this browser is interested in it. Your key stays here: the legs are decrypted on this device.',
} as const;

/** A finalized transfer's legs, read from the indexer's copy (`IndexerFinalizedLegs`). */
export const FINALIZED_LEGS_OFFER = 'The indexer keeps the encrypted legs.';
export const FINALIZED_LEGS_NOTE =
  "Read from the indexer's copy and decrypted on this device. The chain no longer holds these legs, so they can't be checked against it.";
