/**
 * A saved state's health: its badge and message, and (full panel) what the chain sees about it.
 * Presentational: the copy comes from `stateHealthCopy`, the check from the asset provider.
 */

import { SectionLabel } from '@/components/common/SectionLabel';
import type { StateHealthView } from '@/services/confidential/stateHealth';
import type { AccountStateStatus, HandedOverView } from '@/types/asset';
import { shortenHex } from '@/utils/shortenHex';
import {
  Badge,
  Button,
  Group,
  Paper,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { IconArrowBackUp, IconRefresh } from '@tabler/icons-react';
import { ChainRows } from './chain/ChainRows';
import { useAccountName } from './settlement/draft/useDraftSubmit';
import { aboutTime } from './settlement/draftCopy';
import type { StoredStateHashes } from './stateHealthCopy';
import { stateHealthCopy } from './stateHealthCopy';

export interface StateHealthPanelProps {
  status: AccountStateStatus;
  health?: StateHealthView;
  blockTimeMs: number;
  checking: boolean;
  /** Reason "Check now" is disabled (another action holds the state), if any. */
  disabledReason?: string;
  /** Shows a "Check now" button. Rows leave it out: their actions have one. */
  onCheckNow?: () => void;
  /** Card and table rows: badge and message only. */
  compact?: boolean;
  /** The saved state's own hashes, shown until the first check. */
  stored?: StoredStateHashes;
  /** The pending update's proof was given to another submitter. */
  handedOver?: HandedOverView;
  /** Shows "Withdraw proof" for a handed-over proof. */
  onWithdraw?: () => void;
}

const TEXT_COLOR = {
  yellow: 'yellow.8',
  red: 'red.7',
  green: 'green.8',
  gray: 'dimmed',
} as const;

export function StateHealthPanel({
  status,
  health,
  blockTimeMs,
  checking,
  disabledReason,
  onCheckNow,
  compact = false,
  stored,
  handedOver,
  onWithdraw,
}: StateHealthPanelProps) {
  const nameOf = useAccountName();
  const copy = stateHealthCopy(
    status,
    health,
    blockTimeMs,
    stored,
    handedOver && {
      submitter: nameOf(handedOver.submitter),
      ref: shortenHex(handedOver.settlementRef),
      time: aboutTime(handedOver.expiresAtMs),
    },
  );
  const withdrawButton = onWithdraw && copy.badge === 'Proof handed over' && (
    <Button
      size="compact-xs"
      variant="light"
      color="orange"
      leftSection={<IconArrowBackUp size={14} />}
      disabled={!!disabledReason}
      onClick={(e) => {
        e.stopPropagation();
        onWithdraw();
      }}
    >
      Withdraw proof
    </Button>
  );

  const checkButton = onCheckNow && (
    <Tooltip
      label={disabledReason ?? 'Check this state against the chain now'}
      withinPortal
      multiline
      w={260}
    >
      {/* `data-disabled` keeps the tooltip working on a disabled button. */}
      <Button
        size="compact-xs"
        variant="light"
        leftSection={<IconRefresh size={14} />}
        loading={checking}
        data-disabled={disabledReason ? true : undefined}
        aria-disabled={!!disabledReason}
        onClick={(e) => {
          e.stopPropagation();
          if (disabledReason) return;
          onCheckNow();
        }}
      >
        Check now
      </Button>
    </Tooltip>
  );

  const summary = (
    <Stack gap={4}>
      {(copy.badge || checking) && (
        <Group gap={6} wrap="nowrap">
          {copy.badge && (
            <Badge color={copy.color === 'gray' ? 'yellow' : copy.color}>
              {copy.badge}
            </Badge>
          )}
          {checking && (
            <Text size="xs" c="dimmed">
              Checking…
            </Text>
          )}
        </Group>
      )}
      <Text size="xs" c={TEXT_COLOR[copy.color]}>
        {copy.message}
      </Text>
    </Stack>
  );

  if (compact) {
    return (
      <Stack gap={6}>
        {summary}
        {checkButton}
        {withdrawButton}
      </Stack>
    );
  }

  return (
    <Stack gap="sm">
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <div style={{ flex: 1, minWidth: 0 }}>{summary}</div>
        {(checkButton || withdrawButton) && (
          <Stack gap={4} style={{ flexShrink: 0 }}>
            {checkButton}
            {withdrawButton}
          </Stack>
        )}
      </Group>
      {copy.chainRows.length > 0 && (
        <Paper withBorder radius="sm" p="sm">
          <SectionLabel mb="xs">What the chain sees</SectionLabel>
          <ChainRows rows={copy.chainRows} />
          <Text size="xs" c="dimmed" mt="sm">
            {copy.chainNote}
          </Text>
        </Paper>
      )}
    </Stack>
  );
}
