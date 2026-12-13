/**
 * Display text for a settlement's public status: pure, so the wording is tested.
 */

import type { LegStatus } from '@/types/settlement';

/**
 * How to word `settlementPendingFinalizations`. Only an executed transfer is waiting for claims
 * and counter updates; before execution the plain wording is kept.
 */
export function finalizationText(
  settlementStatus: string | undefined,
  count: number,
): { badge: string; short: string; rowLabel: string; tooltip: string } {
  if (settlementStatus === 'Executed') {
    return {
      badge: `Awaiting claim / counter update (${count})`,
      short: `${count} to claim / update`,
      rowLabel: 'Awaiting claim / counter update:',
      tooltip:
        'Each receiver claims the amount and each sender updates their counter. The transfer is finalized when none of these steps remain.',
    };
  }
  return {
    badge: `Pending finalization (${count})`,
    short: `${count} pending finalization`,
    rowLabel: 'Pending finalization:',
    tooltip:
      'Finalization steps recorded on chain. After the transfer executes, receivers claim and senders update their counters.',
  };
}

/** A leg's mediator statuses in index order (the chain's map order is not guaranteed). */
export function sortedMediators(
  mediators: ReadonlyMap<number, LegStatus>,
): [number, LegStatus][] {
  return [...mediators.entries()].sort(([a], [b]) => a - b);
}

/** The last step's label in the transfer modals: shorter on a phone, where steps share a row. */
export function stepLabel(
  outcome: 'done' | 'unknown',
  narrow: boolean,
): string {
  if (outcome === 'unknown') return narrow ? 'Unknown' : 'Outcome unknown';
  return narrow ? 'Done' : 'Complete';
}

/** Under the progress line of the transfer dialogs while they submit. */
export const PROCESSING_HINT =
  'This may take a moment. Please do not close this window.';
