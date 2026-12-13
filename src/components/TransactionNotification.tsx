import { formatBlock } from '@/utils/formatText';
import { Box, Group, Text } from '@mantine/core';
import { ExplorerLink } from './chain/ExplorerLink';
import { TruncatedWithCopy } from './TruncatedWithCopy';

interface TransactionNotificationProps {
  tag: string;
  txHash: string;
  blockNumber?: number;
  blockHash?: string;
  txIndex?: number;
}

export function TransactionNotification({
  tag,
  txHash,
  blockNumber,
  blockHash,
  txIndex,
  error,
}: TransactionNotificationProps & { error?: string }) {
  return (
    <Box>
      {/* Transaction tag/method */}
      <Text size="sm" fw={600} mb="xs">
        {tag}
      </Text>

      {/* Error Message */}
      {error && (
        <Text size="sm" c="red" mb="xs" lh={1.2}>
          {error}
        </Text>
      )}

      {/* Transaction hash with copy button */}
      <TruncatedWithCopy value={txHash} label="Hash" size="xs" />

      {/* Block number and explorer link */}
      <Group gap="md">
        {blockNumber !== undefined && (
          <Text size="xs" c="dimmed">
            Block #{formatBlock(blockNumber)}
          </Text>
        )}

        <ExplorerLink
          blockNumber={blockNumber}
          blockHash={blockHash}
          extrinsicHash={txHash}
          txIndex={txIndex}
        />
      </Group>
    </Box>
  );
}
