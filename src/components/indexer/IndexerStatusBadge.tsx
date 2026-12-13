import { useIndexer } from '@/hooks/useIndexer';
import { Badge, Tooltip, UnstyledButton } from '@mantine/core';
import { IconDatabase } from '@tabler/icons-react';
import { statusBadge } from './indexerCopy';

/** The indexer's status in the app shell; a click checks again. */
export function IndexerStatusBadge() {
  const { status, refresh } = useIndexer();
  const copy = statusBadge(status);
  const badge = (
    <UnstyledButton
      onClick={() => void refresh()}
      aria-label={`${copy.label}. Check again.`}
      data-testid="indexer-status"
      data-state={status.state}
    >
      <Badge
        color={copy.color}
        leftSection={<IconDatabase size={12} />}
        style={{ cursor: 'pointer', textTransform: 'none' }}
      >
        {copy.label}
      </Badge>
    </UnstyledButton>
  );
  if (!copy.detail) return badge;
  return (
    <Tooltip label={copy.detail} multiline w={280} withArrow>
      {badge}
    </Tooltip>
  );
}
