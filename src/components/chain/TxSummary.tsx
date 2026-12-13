import { SectionLabel } from '@/components/common/SectionLabel';
import { TruncatedKey } from '@/components/TruncatedKey';
import type { ChainRecord } from '@/services/confidential/chainRecord';
import { buildExplorerUrl } from '@/utils/explorerUtils';
import { formatBlock } from '@/utils/formatText';
import { Card, Group, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { ChainRecordPanel } from './ChainRecordPanel';
import { ExplorerLink } from './ExplorerLink';

/** One "Label: value" line of a result card. */
export function SummaryRow({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <Group justify="space-between" wrap="nowrap">
      <Text size="sm" c="dimmed" style={{ minWidth: '120px' }}>
        {label}
      </Text>
      <Text size="sm" fw={500} ta="right">
        {children}
      </Text>
    </Group>
  );
}

/**
 * The card of a transaction that went in: its hash and block (and `rows` above them), then the
 * chain's record of it. The explorer link sits in the record's panel when there is one, else
 * under the block.
 */
export function TxSummary({
  txHash,
  blockNumber,
  record,
  rows,
  title = 'Transaction details',
}: {
  txHash: string;
  blockNumber: number;
  record?: ChainRecord | null;
  /** Lines shown before the hash, e.g. the transfer ID. */
  rows?: ReactNode;
  title?: string;
}) {
  const explorer = { blockNumber, extrinsicHash: txHash };
  return (
    <>
      <Card withBorder p="md" w="100%">
        <Stack gap="sm">
          <SectionLabel>{title}</SectionLabel>
          <Stack gap="xs">
            {rows}
            <div>
              <Text size="xs" c="dimmed" mb={4}>
                Transaction hash
              </Text>
              <TruncatedKey value={txHash} />
            </div>
            <SummaryRow label="Block number:">
              {formatBlock(blockNumber)}
            </SummaryRow>
            {!record && buildExplorerUrl(explorer) && (
              <div>
                <ExplorerLink {...explorer} />
              </div>
            )}
          </Stack>
        </Stack>
      </Card>
      {record && <ChainRecordPanel record={record} />}
    </>
  );
}
