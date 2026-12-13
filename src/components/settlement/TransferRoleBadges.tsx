import { RoleBadge } from '@/components/status';
import type { SettlementRole } from '@/types/settlement';
import { Badge } from '@mantine/core';
import type { NeedsAction } from './transferScanView';

/** A transfer's roles for this account, then the action it owes, if any. */
export function TransferRoleBadges({
  roles,
  needsAction,
}: {
  roles: readonly SettlementRole[];
  needsAction?: NeedsAction;
}) {
  return (
    <>
      {roles.map((role) => (
        <RoleBadge key={role} role={role} />
      ))}
      {needsAction && (
        <Badge color="orange" variant="filled" data-testid="needs-action">
          {needsAction.label}
        </Badge>
      )}
    </>
  );
}
