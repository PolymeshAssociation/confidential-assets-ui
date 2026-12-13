import { settlementStatusColor } from '@/config/uiStyle';
import type { BadgeProps } from '@mantine/core';
import { Badge } from '@mantine/core';

/**
 * A settlement's status (`Pending`, `Executed`, ...), coloured from `uiStyle.ts`. Any source's
 * spelling is accepted; an unknown status is gray. `label` replaces the text, not the colour.
 */
export function SettlementStatusBadge({
  status,
  label,
  size,
  testId,
}: {
  status: string;
  label?: string;
  size?: BadgeProps['size'];
  testId?: string;
}) {
  return (
    <Badge
      color={settlementStatusColor(status)}
      size={size}
      data-testid={testId}
    >
      {label ?? status}
    </Badge>
  );
}
