import { SectionLabel } from '@/components/common/SectionLabel';
import { accountStateMessage } from '@/services/confidential/helpers';
import type { DisplayAsset } from '@/types/asset';
import {
  Badge,
  Button,
  Group,
  Paper,
  Stack,
  Text,
  ThemeIcon,
} from '@mantine/core';
import { IconAlertTriangle, IconCoin } from '@tabler/icons-react';
import React, { useId } from 'react';
import { FrozenBadge } from './asset-admin/FrozenBadge';
import classes from './AssetCard.module.css';
import { StateHealthPanel } from './StateHealthPanel';

interface AssetCardAction {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  variant?: 'filled' | 'light' | 'outline' | 'default';
  color?: string;
  /** When set, the action is disabled and this explains why. */
  disabledReason?: string;
  /** What the action does, shown in a tooltip and as the button's title. */
  tooltip?: string;
}

interface AssetCardProps {
  asset: DisplayAsset;
  onViewDetails: () => void;
  hideBalances?: boolean;
  showRegisteredBadge?: boolean;
  actions?: AssetCardAction[];
  /** The chain's block time, for the state health ETA. */
  blockTimeMs?: number;
}

export const AssetCard: React.FC<AssetCardProps> = ({
  asset,
  onViewDetails,
  hideBalances = false,
  showRegisteredBadge = true,
  actions = [],
  blockTimeMs = 6000,
}) => {
  const reasonId = useId();
  const {
    name,
    symbol,
    balance,
    id,
    isRegistered,
    assetType,
    assetSubType,
    totalSupply,
    stateStatus,
    balanceNote,
  } = asset;
  // An unknown outcome or a stale state shows the health panel in place of the message.
  const showHealth =
    stateStatus === 'pendingUnknown' || stateStatus === 'stale';
  const stateMessage = showHealth
    ? undefined
    : accountStateMessage(stateStatus);
  // A held asset whose state couldn't be read shows its status, never a balance (or the total
  // supply in its place).
  const balanceUnknown =
    stateStatus !== undefined && stateStatus !== 'ok' && balance === undefined;

  return (
    <Paper
      p="md"
      radius="md"
      withBorder
      onClick={onViewDetails}
      className={classes.assetCard}
    >
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start">
          <Group gap="xs">
            <ThemeIcon size="lg" radius="md" variant="light" color="brand">
              <IconCoin size={20} />
            </ThemeIcon>
            <div>
              <Text fw={600} size="lg" lineClamp={1} title={name}>
                {name}
              </Text>
              {(assetType || assetSubType) && (
                <Text size="xs" c="dimmed" lineClamp={1}>
                  {[assetType, assetSubType].filter(Boolean).join(' • ')}
                </Text>
              )}
            </div>
          </Group>
          <Group gap={6}>
            <FrozenBadge assetId={id} />
            {showRegisteredBadge && isRegistered && (
              <Badge variant="dot" color="green">
                Registered
              </Badge>
            )}
          </Group>
        </Group>

        <Group justify="space-between" mt="xs">
          <div>
            <SectionLabel>Asset ID</SectionLabel>
            <Text size="sm" fw={500}>
              {id}
            </Text>
          </div>
          {balanceNote && (
            <div style={{ textAlign: 'right' }}>
              <SectionLabel>Balance</SectionLabel>
              <Group gap={4} justify="flex-end">
                <Text size="lg" fw={700} c="dimmed">
                  {balanceNote}
                </Text>
                <Text size="sm" c="dimmed" fw={500}>
                  {symbol}
                </Text>
              </Group>
            </div>
          )}
          {!balanceUnknown && (balance || totalSupply) && (
            <div style={{ textAlign: 'right' }}>
              <SectionLabel>
                {balance ? 'Balance' : 'Total supply'}
              </SectionLabel>
              <Group gap={4} justify="flex-end">
                <Text size="lg" fw={700} c="brand">
                  {balance ? (hideBalances ? '••••••' : balance) : totalSupply}
                </Text>
                <Text size="sm" c="dimmed" fw={500}>
                  {symbol}
                </Text>
              </Group>
            </div>
          )}
        </Group>

        {showHealth && stateStatus && (
          <StateHealthPanel
            status={stateStatus}
            health={asset.stateHealth}
            blockTimeMs={blockTimeMs}
            checking={!!asset.checkingStateHealth}
            handedOver={asset.handedOver}
            compact
          />
        )}

        {stateMessage && (
          <Group gap={6} wrap="nowrap">
            <IconAlertTriangle
              size={14}
              color={
                stateStatus === 'pendingUnknown'
                  ? 'var(--mantine-color-yellow-6)'
                  : 'var(--mantine-color-red-6)'
              }
              style={{ flexShrink: 0 }}
            />
            <Text
              size="xs"
              c={stateStatus === 'pendingUnknown' ? 'yellow.7' : 'red.7'}
            >
              {stateMessage}
            </Text>
          </Group>
        )}
      </Stack>

      {actions.length > 0 && (
        <Stack gap={4} mt="md">
          <Group gap="xs">
            {actions.map((action, index) => (
              // `data-disabled` instead of `disabled` keeps the button focusable, so a
              // screen reader reaches the reason it points to.
              <Button
                key={index}
                variant={action.variant || 'light'}
                color={action.color}
                size="xs"
                leftSection={action.icon}
                title={action.tooltip}
                data-disabled={action.disabledReason ? true : undefined}
                aria-disabled={!!action.disabledReason}
                aria-describedby={
                  action.disabledReason ? `${reasonId}-${index}` : undefined
                }
                onClick={(e) => {
                  e.stopPropagation();
                  if (action.disabledReason) {
                    e.preventDefault();
                    return;
                  }
                  action.onClick();
                }}
                // Grow, but never shrink below the label: three actions wrap instead of clipping.
                style={{ flex: '1 0 auto' }}
              >
                {action.label}
              </Button>
            ))}
          </Group>
          {/* Why an action is unavailable, as text under the buttons rather than a tooltip:
              a tooltip doesn't show on touch screens, and both would say the same. */}
          {actions.map((action, index) =>
            action.disabledReason ? (
              <Text
                key={action.label}
                id={`${reasonId}-${index}`}
                size="xs"
                c="dimmed"
              >
                {action.label}: {action.disabledReason}
              </Text>
            ) : null,
          )}
        </Stack>
      )}
    </Paper>
  );
};
