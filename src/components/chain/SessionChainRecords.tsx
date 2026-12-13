import type { ChainRecordScope } from '@/context/chain-record';
import { useChainRecords } from '@/hooks/useChainRecords';
import { Button, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { ChainRecordPanel } from './ChainRecordPanel';

/** Records shown at once; the rest behind "Show older". */
const SHOWN = 3;

/**
 * This session's transactions of `scope`, newest first, each as its "What the chain sees"
 * panel. Renders nothing when there is none.
 */
export function SessionChainRecords({
  scope,
  title,
}: {
  scope: ChainRecordScope;
  title: string;
}) {
  const records = useChainRecords(scope);
  const [showAll, setShowAll] = useState(false);
  if (records.length === 0) return null;
  const shown = showAll ? records : records.slice(0, SHOWN);
  return (
    <Stack gap="xs" data-testid="session-chain-records">
      <Text size="sm" fw={600}>
        {title}
      </Text>
      {shown.map((r) => (
        <ChainRecordPanel key={r.id} record={r.record} />
      ))}
      {!showAll && records.length > SHOWN && (
        <Button
          variant="subtle"
          size="compact-xs"
          onClick={() => setShowAll(true)}
        >
          Show older ({records.length - SHOWN})
        </Button>
      )}
    </Stack>
  );
}
