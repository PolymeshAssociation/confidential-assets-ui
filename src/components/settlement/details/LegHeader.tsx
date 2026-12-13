import { LegStatusBadge, RoleBadge } from '@/components/status';
import type { LegAffirmationStatus, SettlementRole } from '@/types/settlement';
import { Badge, Group, Stack, Text } from '@mantine/core';
import { sortedMediators } from '../settlementStatusText';

/** The badge of the account's own role in a leg. */
const YOU_AS: Record<SettlementRole, string> = {
  sender: 'You: Sender',
  receiver: 'You: Receiver',
  mediator: 'You: Mediator',
  auditor: 'You: Auditor',
};

/**
 * A leg's accordion header: its number, the account's roles in it, whether it failed or does not
 * involve the account, and each party's status on chain.
 */
export function LegHeader({
  legId,
  roles,
  failed,
  notInvolved,
  affirmStatus,
}: {
  legId: number;
  /** The account's roles, from the decryption (none until then). */
  roles: readonly SettlementRole[];
  failed: boolean;
  notInvolved: boolean;
  affirmStatus: LegAffirmationStatus | undefined;
}) {
  return (
    <Stack gap="xs" w="100%">
      <Group gap="xs" wrap="wrap">
        <Text fw={500} size="sm">
          Leg {legId}
        </Text>
        {roles.map((role) => (
          <RoleBadge key={role} role={role} size="xs" label={YOU_AS[role]} />
        ))}
        {failed && (
          <Badge size="xs" color="red" variant="filled">
            Failed
          </Badge>
        )}
        {notInvolved && (
          <Badge size="xs" color="gray">
            Not involved
          </Badge>
        )}
      </Group>

      {affirmStatus && (
        // The badges name their party, so they need no arrow or divider between them:
        // separators would be left dangling at the end of a line when the badges wrap.
        // A mediator's label is 1-based ("Mediator 1" for index 0).
        <Group gap={6} wrap="wrap">
          <LegStatusBadge
            status={affirmStatus.sender}
            label="Sender"
            withIcon
          />
          <LegStatusBadge
            status={affirmStatus.receiver}
            label="Receiver"
            withIcon
          />
          {sortedMediators(affirmStatus.mediators).map(([idx, status]) => (
            <div key={idx}>
              <LegStatusBadge
                status={status}
                label={
                  affirmStatus.mediators.size === 1
                    ? 'Mediator'
                    : `Mediator ${idx + 1}`
                }
                withIcon
              />
            </div>
          ))}
        </Group>
      )}
    </Stack>
  );
}
