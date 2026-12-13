import type { DecryptedLegResult } from '@/types/settlement';

/** The toast after a batch decryption. */
export interface DecryptSummary {
  title: string;
  message: string;
  color: 'green' | 'yellow' | 'red';
}

/**
 * Sums up a batch decryption of `legCount` legs. Results may be fewer than the legs: the batch
 * stops at a lock (`decryptSettlementLegs`). Any failed or unread leg makes it incomplete,
 * with the first failure's reason (for a lock: "The confidential keys were locked...").
 */
export function decryptSummary(
  legCount: number,
  results: DecryptedLegResult[],
): DecryptSummary {
  const success = results.filter((r) => r.status === 'success').length;
  const notInvolved = results.filter((r) => r.status === 'not-involved').length;
  const failures = results.filter((r) => r.status === 'failed');
  const unread = legCount - results.length;

  const parts = [`Decrypted ${success} of ${legCount} legs`];
  if (notInvolved > 0) parts.push(`${notInvolved} not involved`);
  if (failures.length > 0) parts.push(`${failures.length} failed`);
  if (unread > 0) parts.push(`${unread} not read`);
  const counts =
    parts.length > 1 ? `${parts[0]} (${parts.slice(1).join(', ')})` : parts[0];

  if (failures.length === 0 && unread === 0) {
    return {
      title: 'Decryption complete',
      message: counts,
      color: success > 0 ? 'green' : 'yellow',
    };
  }
  const reason = failures[0]?.error;
  return {
    title: success > 0 ? 'Decryption incomplete' : 'Decryption failed',
    message: reason ? `${counts}. ${reason}` : counts,
    color: success > 0 ? 'yellow' : 'red',
  };
}
