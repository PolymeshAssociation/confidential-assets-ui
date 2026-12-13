import { Box, Group, Paper, Stack, Table, Text } from '@mantine/core';
import { RoleClaimBadge } from './RoleClaimBadge';
import type { RoleTableRow } from './roleClaimView';
import { roleName } from './roleClaimView';

function RowStatus({ row }: { row: RoleTableRow }) {
  return row.badge ? (
    <RoleClaimBadge badge={row.badge} />
  ) : (
    <Text size="xs" c="dimmed">
      {row.note ?? ''}
    </Text>
  );
}

/**
 * Who must hold which role claim, and whether they do. A table from the `xs` breakpoint up; on
 * narrower screens one stacked block per row, status first, so nothing scrolls sideways.
 */
export function RoleClaimsTable({ rows }: { rows: RoleTableRow[] }) {
  if (rows.length === 0) return null;
  return (
    <Box data-testid="role-claims-table">
      <Stack gap="xs" hiddenFrom="xs">
        {rows.map((row) => (
          <Paper key={row.key} withBorder p="xs" radius="sm">
            <Group justify="space-between" wrap="nowrap" gap="xs">
              <Text size="xs" fw={500}>
                {row.who} · {roleName(row.role)}
              </Text>
              <RowStatus row={row} />
            </Group>
            <Text
              size="xs"
              ff="monospace"
              c="dimmed"
              mt={4}
              style={{ overflowWrap: 'anywhere' }}
            >
              {row.claim}
            </Text>
          </Paper>
        ))}
      </Stack>
      <Table.ScrollContainer minWidth={420} visibleFrom="xs">
        <Table verticalSpacing={4} fz="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Who</Table.Th>
              <Table.Th>Role</Table.Th>
              <Table.Th>Required claim</Table.Th>
              <Table.Th>Status</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((row) => (
              <Table.Tr key={row.key}>
                <Table.Td>{row.who}</Table.Td>
                <Table.Td>{roleName(row.role)}</Table.Td>
                <Table.Td>
                  <Text size="xs" ff="monospace">
                    {row.claim}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <RowStatus row={row} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Box>
  );
}
