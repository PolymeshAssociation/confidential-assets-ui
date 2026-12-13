/**
 * One activity row, opened: what the chain shows anyone, next to what this device decrypted.
 */

import { ChainRecordView, ChainRows } from '@/components/chain';
import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import type { ActivityRow } from '@/services/confidential/accountHistory';
import { formatAmount } from '@/utils/tokenAmount';
import { Button, Grid, Stack, Text } from '@mantine/core';
import {
  INDEXER_MATCH_TEXT,
  activityRecord,
  rowTitle,
  signedAmount,
} from './activityView';

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      {typeof children === 'string' ? (
        <Text size="sm">{children}</Text>
      ) : (
        children
      )}
    </div>
  );
}

export function ActivityRowDetails({
  row,
  decimals,
  onOpenTransfer,
}: {
  row: ActivityRow;
  decimals: number;
  onOpenTransfer?: (settlementId: string, legId: number) => void;
}) {
  const record = activityRecord(row);
  const counterpartyLabel =
    row.kind.startsWith('Sender') || row.kind === 'InstantSenderAffirmation'
      ? 'Receiver key'
      : 'Sender key';
  return (
    <Grid gutter="md" data-testid="activity-row-details">
      <Grid.Col span={{ base: 12, sm: 6 }}>
        <Stack gap="xs">
          <Text size="xs" fw={700} tt="uppercase">
            Public (from the indexer)
          </Text>
          {record ? (
            <ChainRecordView
              record={record}
              unmatchedText={INDEXER_MATCH_TEXT}
              extra={
                <ChainRows
                  size="xs"
                  rows={[
                    ...(row.public.mintAmount !== null
                      ? [
                          {
                            label:
                              'Minted amount (public for a mint, as are the account and the asset)',
                            value: formatAmount(
                              row.public.mintAmount,
                              decimals,
                            ),
                          },
                        ]
                      : []),
                    ...(row.public.legBytesLength !== null
                      ? [
                          {
                            label: 'Encrypted leg',
                            value: `${row.public.legBytesLength} bytes`,
                          },
                        ]
                      : []),
                    ...(row.leg?.memo
                      ? [{ label: 'Memo', value: row.leg.memo }]
                      : []),
                  ]}
                />
              }
            />
          ) : (
            <Field label="Kind">{row.kind}</Field>
          )}
        </Stack>
      </Grid.Col>
      <Grid.Col span={{ base: 12, sm: 6 }}>
        <Stack gap="xs">
          <Text size="xs" fw={700} tt="uppercase">
            Decrypted on this device
          </Text>
          <Field label="What">{rowTitle(row.kind)}</Field>
          <Field label="Amount">
            {row.amount !== null
              ? signedAmount(row.amount, row.direction, decimals)
              : row.leg?.amount
                ? `${formatAmount(row.leg.amount, decimals)} (leg amount; this update moved none)`
                : '–'}
          </Field>
          {row.leg && (
            <Field label={counterpartyLabel}>
              {row.leg.counterpartyEncryptionKey ? (
                <TruncatedWithCopy
                  value={row.leg.counterpartyEncryptionKey}
                  size="sm"
                />
              ) : (
                <Text size="sm">Hidden</Text>
              )}
            </Field>
          )}
          <Field label="Balance after">
            {formatAmount(row.balanceAfter, decimals)}
          </Field>
          <Field label="Pending transfers after">
            {String(row.counterAfter)}
          </Field>
          {row.leg && onOpenTransfer && (
            <Button
              size="xs"
              variant="light"
              onClick={() =>
                onOpenTransfer(row.leg!.settlementId, row.leg!.legId)
              }
            >
              Open transfer
            </Button>
          )}
        </Stack>
      </Grid.Col>
    </Grid>
  );
}
