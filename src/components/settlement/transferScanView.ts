/**
 * What the transfer list shows for the legs a scan found: the action a record asks of the
 * account, from the chain when the page has read it, else from the indexer. Pure.
 */

import type { InboxActionKey } from '@/services/confidential/inboxAction';
import {
  INBOX_ACTION_LABELS,
  firstInboxAction,
  partyStatusFromChain,
  partyStatusFromIndexer,
} from '@/services/confidential/inboxAction';
import type { FoundLeg } from '@/services/confidential/legScan';
import type { AffirmRole } from '@/types/roles';
import type { SettlementChainData } from '@/types/settlement';
import { formatTime } from '@/utils/formatDate';
import { formatBlock, formatCount } from '@/utils/formatText';

/** A leg the key matched, with the indexer's view of it if this session scanned it. */
export interface ScanLegView {
  settlementId: string;
  legId: number;
  roles: AffirmRole[];
  mediatorIndex?: number;
  /** The indexer's view, from the scan that found the leg, with the block it was at. */
  details?: Pick<FoundLeg, 'settlementStatus' | 'affirmations'> & {
    indexerBlock?: number;
  };
}

export interface NeedsAction {
  action: Exclude<InboxActionKey, 'none'>;
  /** "Claim", or "Claim (indexer, block 7,787)" when only the indexer said so. */
  label: string;
  source: 'chain' | 'indexer';
}

/**
 * The first action owed on any of a settlement's found legs, or `null`. Once the page has
 * loaded `chainData`, only the chain counts: a leg it no longer holds (a finalized settlement's
 * legs are removed) owes nothing, whatever the scan saw. Before that, the indexer's view, labelled
 * with the block of the scan that found the leg.
 */
export function needsActionFor(
  legs: readonly ScanLegView[],
  chainData: SettlementChainData | undefined,
): NeedsAction | null {
  for (const leg of legs) {
    let action: InboxActionKey = 'none';
    let source: NeedsAction['source'] = 'chain';
    if (chainData) {
      const chainLeg = chainData.legAffirmations.get(leg.legId);
      if (chainLeg) {
        action = firstInboxAction(chainData.status, leg.roles, (role) =>
          partyStatusFromChain(chainLeg, role, leg.mediatorIndex),
        );
      }
    } else if (leg.details) {
      source = 'indexer';
      const rows = leg.details.affirmations;
      action = firstInboxAction(
        leg.details.settlementStatus,
        leg.roles,
        (role) => partyStatusFromIndexer(rows, role, leg.mediatorIndex),
      );
    }
    if (action === 'none') continue;
    const base = INBOX_ACTION_LABELS[action];
    const indexerBlock = leg.details?.indexerBlock;
    return {
      action,
      source,
      label:
        source === 'indexer'
          ? `${base} (indexer${indexerBlock !== undefined ? `, block ${formatBlock(indexerBlock)}` : ''})`
          : base,
    };
  }
  return null;
}

/** "Checked 120 of 252 open legs · 3 are yours". */
export function scanProgressLine(p: {
  scanned: number;
  total?: number;
  found: number;
}): string {
  const of = p.total !== undefined ? ` of ${formatCount(p.total)}` : '';
  return `Checked ${formatCount(p.scanned)}${of} open legs · ${p.found} ${p.found === 1 ? 'is' : 'are'} yours`;
}

/** "Checked 81 open legs up to block 7,787 · 3 are yours · 12:04", plus unreadable legs. */
export function scanResultLine(
  s: {
    scanned: number;
    found: number;
    undecodable: number;
    finalizedNumber: number;
    at: number;
  },
  /** Every leg the account's scans have matched so far, this one included. */
  known?: number,
): string {
  const time = formatTime(s.at);
  const unreadable =
    s.undecodable > 0 ? ` · ${s.undecodable} could not be read` : '';
  // A scan resumes after the last one: say how many are new, and how many are known in all.
  const yours =
    known !== undefined && known > s.found
      ? `${s.found} new · ${known} yours in all`
      : `${s.found} ${s.found === 1 ? 'is' : 'are'} yours`;
  return `Checked ${formatCount(s.scanned)} open legs up to block ${formatBlock(s.finalizedNumber)} · ${yours}${unreadable} · ${time}`;
}

/** The dimmed line on the View Transfer tab while the indexer is ready. */
export const VIEW_TRANSFER_SCAN_HINT =
  "Use this for a transfer the scan can't find. Transfers you only audit are listed on the Auditing and mediation page.";

/** The scan bar's words. */
export const SCAN_STARTING = 'Starting…';
export const SCAN_NEEDS_ACCOUNT = 'Select a confidential account first.';
export function scanButtonLabel(scannedBefore: boolean): string {
  return scannedBefore ? 'Scan again' : 'Find my transfers';
}
export function scanStopped(error: string): string {
  return `The scan stopped: ${error}`;
}
