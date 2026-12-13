import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import { SettlementStatusBadge } from '@/components/status';
import type { SettlementRecord } from '@/types/settlement';
import { formatDate } from '@/utils/formatDate';
import type { SortDirection } from '@/utils/sort';
import {
  Badge,
  Group,
  Loader,
  Stack,
  Table,
  Text,
  Tooltip,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconChevronDown,
  IconChevronUp,
  IconSelector,
} from '@tabler/icons-react';
import { OutcomeUnknownBadge } from './OutcomeUnknownBadge';
import { TransferRoleBadges } from './TransferRoleBadges';
import { finalizationText } from './settlementStatusText';
import type { TransferRowView, TransferSortField } from './transferListView';

/** My transfers as a table: a row opens the transfer; the headers sort. */
export function TransferTable({
  rows,
  sortField,
  sortDirection,
  onSort,
  onOpen,
  onRemoved,
}: {
  rows: readonly TransferRowView[];
  sortField: TransferSortField;
  sortDirection: SortDirection;
  onSort: (field: TransferSortField) => void;
  onOpen: (settlement: SettlementRecord) => void;
  /** A transfer with an unknown outcome was removed from this device. */
  onRemoved: () => void;
}) {
  const sortable = (field: TransferSortField, label: string) => (
    <SortableTh
      label={label}
      active={sortField === field}
      direction={sortDirection}
      onClick={() => onSort(field)}
    />
  );
  return (
    <Table.ScrollContainer minWidth={800}>
      <Table highlightOnHover striped>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Transfer ID</Table.Th>
            {sortable('roles', 'Roles')}
            {sortable('status', 'Status')}
            {sortable('legs', 'Legs')}
            <Table.Th>
              <Group gap={4} wrap="nowrap">
                <span>Pending</span>
                <Tooltip
                  multiline
                  w={200}
                  label="AFF = pending affirmations, FIN = pending finalizations"
                  withArrow
                >
                  <IconAlertCircle size={14} opacity={0.7} />
                </Tooltip>
              </Group>
            </Table.Th>
            {sortable('date', 'Date')}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((row) => (
            <TransferTableRow
              key={row.settlement.settlementId}
              row={row}
              onOpen={onOpen}
              onRemoved={onRemoved}
            />
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

function SortableTh({
  label,
  active,
  direction,
  onClick,
}: {
  label: string;
  active: boolean;
  direction: SortDirection;
  onClick: () => void;
}) {
  return (
    <Table.Th
      style={{ cursor: 'pointer', userSelect: 'none' }}
      onClick={onClick}
    >
      <Group gap={4} wrap="nowrap">
        <span>{label}</span>
        {active ? (
          direction === 'asc' ? (
            <IconChevronUp size={14} />
          ) : (
            <IconChevronDown size={14} />
          )
        ) : (
          <IconSelector size={14} opacity={0.5} />
        )}
      </Group>
    </Table.Th>
  );
}

const Dash = () => (
  <Text size="xs" c="dimmed">
    -
  </Text>
);

function TransferTableRow({
  row: { settlement, chainData, loading, needsAction },
  onOpen,
  onRemoved,
}: {
  row: TransferRowView;
  onOpen: (settlement: SettlementRecord) => void;
  onRemoved: () => void;
}) {
  return (
    <Table.Tr
      onClick={() => onOpen(settlement)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen(settlement);
        }
      }}
      tabIndex={0}
      style={{ cursor: 'pointer' }}
    >
      <Table.Td>
        <TruncatedWithCopy value={settlement.settlementId} />
      </Table.Td>
      <Table.Td>
        <Group gap={4}>
          <TransferRoleBadges
            roles={settlement.roles}
            needsAction={needsAction}
          />
        </Group>
      </Table.Td>
      <Table.Td>
        {loading ? (
          <Loader size="xs" />
        ) : chainData ? (
          <SettlementStatusBadge status={chainData.status} />
        ) : settlement.outcomeUnknown ? (
          <OutcomeUnknownBadge settlement={settlement} onRemoved={onRemoved} />
        ) : (
          <Dash />
        )}
      </Table.Td>
      <Table.Td>
        {chainData ? <Badge>{chainData.legCount}</Badge> : <Dash />}
      </Table.Td>
      <Table.Td>
        {chainData &&
        (chainData.pendingAffirmations > 0 ||
          chainData.pendingFinalizations > 0) ? (
          <Stack gap={4}>
            {chainData.pendingAffirmations > 0 && (
              <Badge color="orange">
                {chainData.pendingAffirmations} to affirm
              </Badge>
            )}
            {chainData.pendingFinalizations > 0 && (
              <Badge color="yellow">
                {
                  finalizationText(
                    chainData.status,
                    chainData.pendingFinalizations,
                  ).short
                }
              </Badge>
            )}
          </Stack>
        ) : (
          <Dash />
        )}
      </Table.Td>
      <Table.Td>
        <Text size="xs">{formatDate(settlement.createdAt)}</Text>
      </Table.Td>
    </Table.Tr>
  );
}
