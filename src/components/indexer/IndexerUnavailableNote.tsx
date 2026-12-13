import type { IndexerStatusView } from '@/context/indexer/IndexerContext';
import { Alert, Button, Group, Text } from '@mantine/core';
import { IconDatabaseOff } from '@tabler/icons-react';
import type { IndexerFeature } from './indexerCopy';
import { unavailable } from './indexerCopy';

/** Shown in place of a feature the indexer can't serve now, with what still works. */
export function IndexerUnavailableNote({
  status,
  feature,
  onRetry,
}: {
  status: IndexerStatusView;
  feature: IndexerFeature;
  onRetry?: () => void;
}) {
  const copy = unavailable(status, feature);
  return (
    <Alert
      color="gray"
      icon={<IconDatabaseOff size={18} />}
      title={copy.title}
      data-testid="indexer-unavailable"
      data-feature={feature}
    >
      <Text size="sm">{copy.body}</Text>
      {copy.retry && onRetry && status.state !== 'checking' && (
        <Group mt="xs">
          <Button size="xs" variant="default" onClick={onRetry}>
            Retry
          </Button>
        </Group>
      )}
    </Alert>
  );
}
