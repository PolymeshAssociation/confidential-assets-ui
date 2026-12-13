import type { ChainRecord } from '@/services/confidential/chainRecord';
import { ChainRecordView } from './ChainRecordView';
import { ChainSeesPanel } from './ChainSeesPanel';
import { summary } from './chainSeesView';

/** "What the chain sees" for one transaction: collapsed, with its summary line. */
export function ChainRecordPanel({ record }: { record: ChainRecord }) {
  return (
    <ChainSeesPanel summary={summary(record)}>
      <ChainRecordView record={record} />
    </ChainSeesPanel>
  );
}
