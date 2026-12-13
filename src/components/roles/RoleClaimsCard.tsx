import {
  useIdentityRoleClaims,
  useRoleRequirements,
} from '@/hooks/useRoleClaims';
import { ROLE_KINDS } from '@/services/confidential/roleClaims';
import {
  Anchor,
  Card,
  Divider,
  Group,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { RoleClaimBadge } from './RoleClaimBadge';
import { RoleRequirementNote } from './RoleRequirementNote';
import {
  PUBLIC_DATA_TEXT,
  WHO_GRANTS_TEXT,
  isHeldGreen,
  lookupBadge,
  roleName,
  statusBadge,
} from './roleClaimView';

/**
 * "Network roles": for the connected identity, each role this network gates, what it gates,
 * the claim it requires and whether the identity holds it. Nothing on a network that gates
 * no role, or while the requirements are not read.
 */
export function RoleClaimsCard({ did }: { did: string }) {
  const requirementsRead = useRoleRequirements();
  const { lookup, retry } = useIdentityRoleClaims(
    requirementsRead.gated ? did : null,
  );
  if (!requirementsRead.gated || requirementsRead.lookup.state !== 'ready') {
    return null;
  }
  const { requirements } = requirementsRead.lookup.value;
  const roles = ROLE_KINDS.filter((role) => requirements[role]);
  const anyNotHeld =
    lookup.state === 'ready' &&
    roles.some(
      (role) => !isHeldGreen(lookup.value.roles[role], lookup.value.chainNowMs),
    );

  return (
    <Card
      padding="xl"
      shadow="sm"
      radius="md"
      withBorder
      data-testid="role-claims-card"
    >
      <Stack gap="md">
        <Group justify="space-between" align="baseline">
          <Title order={4}>Network roles</Title>
          <Anchor
            component="button"
            size="sm"
            onClick={() => {
              requirementsRead.retry();
              retry();
            }}
          >
            Check again
          </Anchor>
        </Group>
        <Text size="sm" c="dimmed">
          This network requires an identity claim for these roles. What your
          identity holds:
        </Text>
        {roles.map((role, i) => {
          const badge =
            lookup.state === 'ready'
              ? statusBadge(lookup.value.roles[role], lookup.value.chainNowMs)
              : lookupBadge(lookup.state === 'idle' ? 'loading' : lookup.state);
          return (
            <Stack key={role} gap={6}>
              {i > 0 && <Divider />}
              <Group justify="space-between" align="flex-start" wrap="nowrap">
                <Text fw={500}>{roleName(role)}</Text>
                <RoleClaimBadge badge={badge} />
              </Group>
              {badge?.detail && <Text size="xs">{badge.detail}</Text>}
              <RoleRequirementNote requirement={requirements[role]} />
            </Stack>
          );
        })}
        <Divider />
        {anyNotHeld && (
          <Text size="xs" c="dimmed">
            {WHO_GRANTS_TEXT}
          </Text>
        )}
        <Text size="xs" c="dimmed">
          {PUBLIC_DATA_TEXT}
        </Text>
      </Stack>
    </Card>
  );
}
