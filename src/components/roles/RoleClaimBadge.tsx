import { Badge, Stack, Text, Tooltip } from '@mantine/core';
import type { StatusBadge } from './roleClaimView';

interface RoleClaimBadgeProps {
  badge: StatusBadge | null;
  /** Put before the label, e.g. "Auditor". */
  prefix?: string;
  /** Show the detail as text under the badge too (a tooltip shows nothing on touch). */
  inlineDetail?: boolean;
  /** Extra tooltip text, before the detail. */
  explanation?: string;
}

/** A role claim status as a badge, with its detail in a tooltip. */
export function RoleClaimBadge({
  badge,
  prefix,
  inlineDetail = false,
  explanation,
}: RoleClaimBadgeProps) {
  if (!badge) return null;
  const held = badge.color === 'green';
  const label = prefix
    ? held
      ? prefix
      : `${prefix}: ${badge.label.toLowerCase()}`
    : badge.label;
  const tooltip = [explanation, badge.detail].filter(Boolean).join(' ');
  const element = (
    <Badge
      data-testid="role-claim-badge"
      color={badge.color}
      variant={held ? 'light' : 'outline'}
      // A badge's label is clipped with an ellipsis: never let a table or a row shrink it.
      style={{ flexShrink: 0, minWidth: 'max-content' }}
    >
      {label}
    </Badge>
  );
  const withTooltip = tooltip ? (
    <Tooltip label={tooltip} multiline w={320} withArrow>
      {element}
    </Tooltip>
  ) : (
    element
  );
  if (!inlineDetail || !badge.detail) return withTooltip;
  return (
    <Stack gap={2} align="flex-start">
      {withTooltip}
      <Text size="xs" c="dimmed">
        {badge.detail}
      </Text>
    </Stack>
  );
}
