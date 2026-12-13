import { LEG_STATUS_COLOR } from '@/config/uiStyle';
import type { LegStatus } from '@/types/settlement';
import type { BadgeProps } from '@mantine/core';
import { Badge } from '@mantine/core';
import { IconCheck, IconClock, IconX } from '@tabler/icons-react';

const ICONS: Record<LegStatus, React.ReactNode> = {
  Pending: <IconClock size={12} />,
  Affirmed: <IconCheck size={12} />,
  Rejected: <IconX size={12} />,
  Finalized: <IconCheck size={12} />,
};

/**
 * A leg party's affirmation status, coloured from `uiStyle.ts`: `"<label>: <status>"`, or the
 * status alone without a label.
 */
export function LegStatusBadge({
  status,
  label,
  withIcon = false,
  size,
}: {
  status: LegStatus;
  label?: string;
  withIcon?: boolean;
  size?: BadgeProps['size'];
}) {
  return (
    <Badge
      color={LEG_STATUS_COLOR[status]}
      size={size}
      leftSection={withIcon ? ICONS[status] : undefined}
      style={{ flexShrink: 0 }}
    >
      {label ? `${label}: ${status}` : status}
    </Badge>
  );
}
