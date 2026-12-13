import { IndexerLagNote } from '@/components/indexer/IndexerLagNote';
import { IndexerUnavailableNote } from '@/components/indexer/IndexerUnavailableNote';
import { RoleBadge, SettlementStatusBadge } from '@/components/status';
import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import type { IndexerStatusView } from '@/context/indexer/IndexerContext';
import type {
  IndexedSettlementRow,
  IndexedSettlementStatus,
} from '@/services/indexer';
import { SETTLEMENT_STATUSES } from '@/services/indexer';
import type { SettlementRole } from '@/types/settlement';
import { formatDateTime } from '@/utils/formatDate';
import { formatBlock } from '@/utils/formatText';
import { isHex32Lower } from '@/utils/hex';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Pagination,
  SegmentedControl,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useState } from 'react';
import { NOT_FINAL_YET } from './observerCopy';
import { rowView } from './observerView';

/** "Open by transfer ID": works from the chain alone. */
export function OpenByTransferId({
  onOpen,
}: {
  onOpen: (settlementId: string) => void;
}) {
  const [value, setValue] = useState('');
  const id = value.trim().toLowerCase();
  const valid = isHex32Lower(id);
  return (
    <Group
      gap="xs"
      align="flex-end"
      wrap="wrap"
      data-testid="observer-open-by-id"
    >
      <TextInput
        label="Open by transfer ID"
        placeholder="0x… (32 bytes)"
        value={value}
        onChange={(e) => setValue(e.currentTarget.value)}
        style={{ flex: 1, minWidth: 260 }}
        error={
          value && !valid ? 'A transfer ID is 0x and 64 hex digits.' : null
        }
      />
      <Button disabled={!valid} onClick={() => onOpen(id)}>
        Open
      </Button>
    </Group>
  );
}

/** The network's transfers, newest first, from the indexer (public data only). */
export function ObserverSettlementList({
  indexerReady,
  status,
  rows,
  totalCount,
  pageSize,
  page,
  onPage,
  filter,
  onFilter,
  loading,
  error,
  onRetry,
  onOpen,
  selectedId,
  finalizedBlock,
  roles,
  rolesNote,
}: {
  indexerReady: boolean;
  status: IndexerStatusView;
  rows: IndexedSettlementRow[];
  totalCount: number;
  pageSize: number;
  page: number;
  onPage: (page: number) => void;
  filter: IndexedSettlementStatus | null;
  onFilter: (status: IndexedSettlementStatus | null) => void;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onOpen: (settlementId: string) => void;
  selectedId: string | null;
  finalizedBlock: number | null;
  /** Key mode: the selected key's roles per transfer (from `scanLegs`). */
  roles?: ReadonlyMap<string, readonly SettlementRole[]>;
  rolesNote?: string | null;
}) {
  const pages = Math.max(1, Math.ceil(totalCount / pageSize));
  return (
    <Card withBorder padding="md" radius="md">
      <Stack gap="sm" data-testid="observer-transfers">
        <Title order={5}>Transfers</Title>
        {!indexerReady ? (
          <IndexerUnavailableNote
            status={status}
            feature="observer"
            onRetry={onRetry}
          />
        ) : (
          <>
            <IndexerLagNote status={status} />
            <SegmentedControl
              size="xs"
              value={filter ?? 'all'}
              onChange={(v) =>
                onFilter(v === 'all' ? null : (v as IndexedSettlementStatus))
              }
              data={[
                { value: 'all', label: 'All' },
                ...SETTLEMENT_STATUSES.map((s) => ({ value: s, label: s })),
              ]}
              data-testid="observer-status-filter"
            />
            {rolesNote && (
              <Text size="xs" c="dimmed">
                {rolesNote}
              </Text>
            )}
            {error ? (
              <Alert color="red" title="The indexer did not answer">
                <Text size="sm">{error}</Text>
                <Button size="xs" variant="default" mt="xs" onClick={onRetry}>
                  Retry
                </Button>
              </Alert>
            ) : !loading && rows.length === 0 ? (
              <Text c="dimmed" ta="center" py="md">
                No transfer.
              </Text>
            ) : (
              <Table.ScrollContainer minWidth={720}>
                <Table striped highlightOnHover verticalSpacing="xs">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Transfer ID</Table.Th>
                      <Table.Th>Status</Table.Th>
                      <Table.Th>Legs</Table.Th>
                      <Table.Th>Memo (public)</Table.Th>
                      <Table.Th>Block</Table.Th>
                      <Table.Th />
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {rows.map((raw) => {
                      const row = rowView(raw, finalizedBlock);
                      const found = roles?.get(row.settlementId);
                      return (
                        <Table.Tr
                          key={row.settlementId}
                          data-testid="observer-row"
                          bg={
                            selectedId === row.settlementId
                              ? 'var(--mantine-color-blue-light)'
                              : undefined
                          }
                        >
                          <Table.Td>
                            <TruncatedWithCopy value={row.settlementId} />
                          </Table.Td>
                          <Table.Td>
                            <Group gap={4}>
                              <SettlementStatusBadge status={row.status} />
                              {row.notFinal && (
                                <Badge color="yellow">{NOT_FINAL_YET}</Badge>
                              )}
                            </Group>
                          </Table.Td>
                          <Table.Td>{row.legCount}</Table.Td>
                          <Table.Td>
                            <Text size="sm" lineClamp={1} maw={200}>
                              {row.memo ?? '–'}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">#{formatBlock(row.block)}</Text>
                            <Text size="xs" c="dimmed">
                              {formatDateTime(row.atMs)}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Group gap={4} wrap="nowrap">
                              {found?.map((r) => (
                                <RoleBadge
                                  key={r}
                                  role={r}
                                  testId="observer-role-badge"
                                />
                              ))}
                              <Button
                                size="compact-xs"
                                variant="light"
                                onClick={() => onOpen(row.settlementId)}
                              >
                                Open
                              </Button>
                            </Group>
                          </Table.Td>
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
            <Group justify="space-between">
              {loading ? <Loader size="xs" /> : <span />}
              {pages > 1 && (
                <Pagination
                  total={pages}
                  value={page}
                  onChange={onPage}
                  size="sm"
                />
              )}
            </Group>
          </>
        )}
        <OpenByTransferId onOpen={onOpen} />
      </Stack>
    </Card>
  );
}
