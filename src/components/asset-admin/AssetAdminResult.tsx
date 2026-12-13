import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import { ChainRecordPanel, ExplorerLink } from '@/components/chain';
import type { ChainRecord } from '@/services/confidential/chainRecord';
import { buildExplorerUrl } from '@/utils/explorerUtils';
import { formatBlock } from '@/utils/formatText';
import { Alert, Group, Stack, Text } from '@mantine/core';
import { IconCircleCheck } from '@tabler/icons-react';
import type { ReactNode } from 'react';

/** What the chain recorded for an asset administration call. Plain values only. */
export interface AssetAdminRecord {
  /** The event, e.g. 'AssetFrozen'; undefined when the chain emitted none. */
  eventName?: string;
  blockNumber: number;
  blockHash: string;
  txIndex: number;
  /** The asset's new leaf (`AssetStateLeafUpdated`). */
  assetLeaf?: string;
  /** Extra rows: the authority, the new lists, ... */
  children?: ReactNode;
  /** The call's public record, shown in the shared "What the chain sees" panel. */
  chainRecord?: ChainRecord;
}

/** The result of a freeze, unfreeze or key change: the event, the block and the new leaf. */
export function AssetAdminResult({
  eventName,
  blockNumber,
  blockHash,
  txIndex,
  assetLeaf,
  children,
  chainRecord,
}: AssetAdminRecord) {
  const explorer = { blockNumber, blockHash, txIndex };
  return (
    <Alert
      data-testid="asset-admin-result"
      color={eventName ? 'green' : 'blue'}
      icon={<IconCircleCheck size={16} />}
      title={
        eventName
          ? `In block #${formatBlock(blockNumber)}: ConfidentialAssets.${eventName}`
          : `In block #${formatBlock(blockNumber)}`
      }
    >
      <Stack gap={6}>
        {!eventName && (
          <Text size="sm">
            The asset was already in this state. The chain accepted the call and
            changed nothing.
          </Text>
        )}
        {children}
        {assetLeaf && (
          <Group justify="space-between" wrap="nowrap">
            <Text size="xs" c="dimmed">
              New asset leaf (public)
            </Text>
            <TruncatedWithCopy value={assetLeaf} size="xs" />
          </Group>
        )}
        {buildExplorerUrl(explorer) && (
          <div>
            <ExplorerLink {...explorer} label="View in explorer" />
          </div>
        )}
        {chainRecord && <ChainRecordPanel record={chainRecord} />}
      </Stack>
    </Alert>
  );
}
