import { Badge } from '@mantine/core';
import { IconDatabase } from '@tabler/icons-react';

/** Marks what was read from the indexer's copy rather than from the chain. */
export function FromIndexerBadge() {
  return (
    <Badge color="grape" leftSection={<IconDatabase size={12} />}>
      From the indexer
    </Badge>
  );
}
