import type { ChainRecordScope } from '@/context/chain-record';
import { useChainRecords } from '@/hooks/useChainRecords';
import type { ChainCall } from '@/services/confidential/chainRecord';
import { ChainRecordPanel } from './ChainRecordPanel';

/**
 * The panel of the newest `call` remembered for `scope` since `since` (ms since the epoch),
 * for a completion step whose action returns no record. Nothing when there is none.
 */
export function RecentChainRecordPanel({
  scope,
  call,
  since,
}: {
  scope: ChainRecordScope | null;
  call: ChainCall;
  since: number | null;
}) {
  const records = useChainRecords(since === null ? null : scope);
  const found = records.find(
    (r) => r.record.envelope.call === call && since !== null && r.at >= since,
  );
  return found ? <ChainRecordPanel record={found.record} /> : null;
}
