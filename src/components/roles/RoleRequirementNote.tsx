import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import type { RoleRequirement } from '@/services/confidential/roleClaims';
import { Code, Group, Stack, Text } from '@mantine/core';
import { requirementLine, roleGates } from './roleClaimView';

interface RoleRequirementNoteProps {
  /** null or undefined: the role is not gated, and nothing is shown. */
  requirement: RoleRequirement | null | undefined;
  /** Leave out what the role gates (when the context already says it). */
  hideGates?: boolean;
}

/** What a role gates on chain and the claim it requires, from whom. */
export function RoleRequirementNote({
  requirement,
  hideGates = false,
}: RoleRequirementNoteProps) {
  if (!requirement) return null;
  const line = requirementLine(requirement);
  return (
    <Stack
      gap={4}
      data-testid={`role-requirement-${requirement.role.toLowerCase()}`}
    >
      {!hideGates && (
        <Text size="xs" c="dimmed">
          {roleGates(requirement.role, requirement.specRole)}
        </Text>
      )}
      {line.kind === 'blocked' ? (
        <Text size="xs" c="dimmed">
          {line.text}
        </Text>
      ) : (
        <Group gap={4} wrap="wrap">
          <Text size="xs" c="dimmed">
            Requires the claim <Code fz="xs">{line.claim}</Code> from{' '}
            {line.issuerWord}:
          </Text>
          {line.issuers.map((did) => (
            <TruncatedWithCopy key={did} value={did} size="xs" />
          ))}
        </Group>
      )}
    </Stack>
  );
}
