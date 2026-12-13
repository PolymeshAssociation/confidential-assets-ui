import type { DemoGateReason } from '@/services/chainKind';
import { Alert, Stack, Text } from '@mantine/core';
import { IconInfoCircle } from '@tabler/icons-react';
import { DEV_CHAIN_HINT, demoGateSentence } from './demoGateCopy';

/** Why the guided demo can't run here, and how to run it. */
export function DemoUnavailableNote({ reason }: { reason: DemoGateReason }) {
  return (
    <Alert
      color="gray"
      icon={<IconInfoCircle size={16} />}
      data-testid="demo-unavailable"
    >
      <Stack gap={4}>
        <Text size="sm">{demoGateSentence(reason)}</Text>
        {reason !== 'public-network' && (
          <Text size="xs" c="dimmed">
            {DEV_CHAIN_HINT}
          </Text>
        )}
      </Stack>
    </Alert>
  );
}
