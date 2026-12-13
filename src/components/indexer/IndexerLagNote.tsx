import type { IndexerStatusView } from '@/context/indexer/IndexerContext';
import { Alert } from '@mantine/core';
import { lagNote } from './indexerCopy';

/** A line above a working feature while the indexer is behind the chain. */
export function IndexerLagNote({ status }: { status: IndexerStatusView }) {
  const note = lagNote(status);
  if (!note) return null;
  return (
    <Alert color="yellow" py="xs" data-testid="indexer-lag">
      {note}
    </Alert>
  );
}
