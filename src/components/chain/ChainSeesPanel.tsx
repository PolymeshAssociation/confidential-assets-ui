import { Button, Collapse, Group, Paper, Stack, Text } from '@mantine/core';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { useState } from 'react';

/**
 * The collapsible "What the chain sees" panel. Collapsed, it shows a one-line `summary`
 * beside its title.
 */
export function ChainSeesPanel({
  summary,
  defaultOpen = false,
  children,
}: {
  summary?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Paper withBorder p="xs" w="100%" data-testid="chain-sees">
      <Group gap="xs" wrap="wrap">
        <Button
          variant="subtle"
          size="compact-xs"
          color="gray"
          aria-expanded={open}
          leftSection={
            open ? (
              <IconChevronDown size={14} />
            ) : (
              <IconChevronRight size={14} />
            )
          }
          onClick={() => setOpen((o) => !o)}
        >
          What the chain sees
        </Button>
        {!open && summary && (
          <Text size="xs" c="dimmed" data-testid="chain-sees-summary">
            {summary}
          </Text>
        )}
      </Group>
      <Collapse in={open}>
        <Stack gap="sm" mt="xs">
          {children}
        </Stack>
      </Collapse>
    </Paper>
  );
}
