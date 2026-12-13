import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import { Box, Group, Stack, Text } from '@mantine/core';

export interface ChainRowItem {
  label: string;
  value: string;
  /** Hex or an address: monospace; a long value is shortened, with a copy button. */
  mono?: boolean;
}

/** Label and value rows, as the state check and the "What the chain sees" panel show them. */
export function ChainRows({
  rows,
  size = 'sm',
}: {
  rows: readonly ChainRowItem[];
  size?: 'xs' | 'sm';
}) {
  return (
    <Stack gap={6}>
      {rows.map((row) => (
        <Group
          key={`${row.label}:${row.value}`}
          justify="space-between"
          wrap="nowrap"
          gap="md"
          align="flex-start"
        >
          {/* The label wraps between words; a shortened key keeps its width, so its copy button stays in view. */}
          <Text size={size} c="dimmed">
            {row.label}
          </Text>
          {row.mono && row.value.length > 20 ? (
            <Box style={{ flexShrink: 0 }}>
              <TruncatedWithCopy value={row.value} size={size} />
            </Box>
          ) : (
            <Text
              size={size}
              ff={row.mono ? 'monospace' : undefined}
              ta="right"
              style={{ minWidth: 0, overflowWrap: 'anywhere' }}
            >
              {row.value}
            </Text>
          )}
        </Group>
      ))}
    </Stack>
  );
}
