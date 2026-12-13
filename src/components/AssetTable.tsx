import { accountStateMessage } from '@/services/confidential/helpers';
import type { DisplayAsset } from '@/types/asset';
import {
  ActionIcon,
  Badge,
  Group,
  Stack,
  Table,
  Text,
  Tooltip,
} from '@mantine/core';
import React from 'react';
import { StateHealthPanel } from './StateHealthPanel';
import { FrozenBadge } from './asset-admin/FrozenBadge';

interface AssetAction {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  color?: string;
  /** When set, the action is disabled and this explains why. */
  disabledReason?: string;
  /** What the action does, shown in its tooltip (default: the label). */
  tooltip?: string;
}

interface AssetTableProps {
  assets: Array<DisplayAsset>;
  onViewDetails: (asset: DisplayAsset) => void;
  hideBalances?: boolean;
  showRegisteredStatus?: boolean;
  getActions?: (asset: DisplayAsset) => AssetAction[];
  showActionsColumn?: boolean;
  showTotalSupply?: boolean;
  onSort?: (field: string) => void;
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
  /** The chain's block time, for the state health ETA. */
  blockTimeMs?: number;
}

export const AssetTable: React.FC<AssetTableProps> = ({
  assets,
  onViewDetails,
  hideBalances = false,
  showRegisteredStatus = true,
  getActions,
  showActionsColumn = true,
  showTotalSupply = false,
  onSort,
  sortField,
  sortDirection,
  blockTimeMs = 6000,
}) => {
  const renderSortableHeader = (field: string, label: string) => (
    <Table.Th
      style={onSort ? { cursor: 'pointer', userSelect: 'none' } : undefined}
      onClick={() => onSort?.(field)}
    >
      <Group gap={4} wrap="nowrap">
        {label}
        {onSort && sortField === field && (
          <Text size="xs">{sortDirection === 'asc' ? '↑' : '↓'}</Text>
        )}
      </Group>
    </Table.Th>
  );

  return (
    <Table.ScrollContainer minWidth={700}>
      <Table highlightOnHover striped>
        <Table.Thead>
          <Table.Tr>
            {renderSortableHeader('name', 'Name')}
            {renderSortableHeader('symbol', 'Symbol')}
            {renderSortableHeader('type', 'Type')}
            {renderSortableHeader(
              showTotalSupply ? 'totalSupply' : 'balance',
              showTotalSupply ? 'Total supply' : 'Balance',
            )}
            <Table.Th>ID</Table.Th>
            {showRegisteredStatus && <Table.Th>Status</Table.Th>}
            {showActionsColumn && (
              <Table.Th style={{ textAlign: 'right' }}>Actions</Table.Th>
            )}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {assets.map((asset) => {
            const actions = getActions?.(asset) || [];

            return (
              <Table.Tr
                key={asset.id}
                style={{ cursor: 'pointer' }}
                onClick={() => onViewDetails(asset)}
              >
                <Table.Td>
                  <Group gap={6} wrap="nowrap">
                    <Text size="sm" fw={500}>
                      {asset.name}
                    </Text>
                    <FrozenBadge assetId={asset.id} />
                  </Group>
                </Table.Td>
                <Table.Td>
                  <Text size="sm" c="dimmed">
                    {asset.symbol}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="sm" c="dimmed" lineClamp={1}>
                    {[asset.assetType, asset.assetSubType]
                      .filter(Boolean)
                      .join(' • ') || '-'}
                  </Text>
                </Table.Td>
                <Table.Td>
                  {showTotalSupply ? (
                    <Text size="sm" fw={600}>
                      {asset.totalSupply || '0'}
                    </Text>
                  ) : asset.stateStatus === 'pendingUnknown' ||
                    asset.stateStatus === 'stale' ? (
                    <Stack gap={4}>
                      {asset.balanceNote && (
                        <Text size="sm" fw={600} c="dimmed">
                          {asset.balanceNote}
                        </Text>
                      )}
                      <StateHealthPanel
                        status={asset.stateStatus}
                        health={asset.stateHealth}
                        blockTimeMs={blockTimeMs}
                        checking={!!asset.checkingStateHealth}
                        handedOver={asset.handedOver}
                        compact
                      />
                    </Stack>
                  ) : asset.balance ? (
                    <Stack gap={2}>
                      <Text size="sm" fw={600}>
                        {hideBalances ? '••••••' : asset.balance}
                      </Text>
                      {accountStateMessage(asset.stateStatus) && (
                        <Text size="xs" c="yellow.7">
                          {accountStateMessage(asset.stateStatus)}
                        </Text>
                      )}
                    </Stack>
                  ) : accountStateMessage(asset.stateStatus) ? (
                    <Text size="xs" c="red.7">
                      {accountStateMessage(asset.stateStatus)}
                    </Text>
                  ) : (
                    <Text size="sm" c="dimmed">
                      -
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{asset.id}</Text>
                </Table.Td>
                {showRegisteredStatus && (
                  <Table.Td>
                    {asset.isRegistered && (
                      <Badge variant="dot" color="green">
                        Registered
                      </Badge>
                    )}
                  </Table.Td>
                )}
                {showActionsColumn && actions.length === 0 && <Table.Td />}
                {showActionsColumn && actions.length > 0 && (
                  <Table.Td>
                    <Group justify="flex-end" gap="xs">
                      {actions.map((action) => (
                        <Tooltip
                          multiline
                          maw={280}
                          key={action.label}
                          label={
                            action.disabledReason
                              ? `${action.label}: ${action.disabledReason}`
                              : action.tooltip
                                ? `${action.label}: ${action.tooltip}`
                                : action.label
                          }
                        >
                          {/* `data-disabled` instead of `disabled`: a disabled button gets
                              no mouse events, so its tooltip would not show. */}
                          <ActionIcon
                            variant="light"
                            color={action.color}
                            data-disabled={
                              action.disabledReason ? true : undefined
                            }
                            aria-disabled={!!action.disabledReason}
                            aria-label={action.label}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (action.disabledReason) {
                                e.preventDefault();
                                return;
                              }
                              action.onClick();
                            }}
                          >
                            {action.icon}
                          </ActionIcon>
                        </Tooltip>
                      ))}
                    </Group>
                  </Table.Td>
                )}
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
};
