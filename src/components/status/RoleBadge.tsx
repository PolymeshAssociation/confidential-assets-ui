import { ROLE_COLOR } from '@/config/uiStyle';
import type { SettlementRole } from '@/types/settlement';
import type { BadgeProps } from '@mantine/core';
import { Badge } from '@mantine/core';

/** A role in a leg or an asset, coloured from `uiStyle.ts`. The text is `label`, else the role. */
export function RoleBadge({
  role,
  label,
  size,
  testId,
  textTransform,
}: {
  role: SettlementRole;
  label?: string;
  size?: BadgeProps['size'];
  testId?: string;
  /** `'none'` keeps the label's own case (the badge default is upper case). */
  textTransform?: 'none';
}) {
  return (
    <Badge
      color={ROLE_COLOR[role]}
      size={size}
      data-testid={testId}
      tt={textTransform}
    >
      {label ?? role}
    </Badge>
  );
}
