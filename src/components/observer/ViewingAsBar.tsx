import { Anchor, Group, SegmentedControl, Stack, Text } from '@mantine/core';
import { IconEye, IconKey } from '@tabler/icons-react';
import { OBSERVER_COPY } from './observerCopy';
import type { ViewMode } from './observerView';

/**
 * "Viewing as": the public record, or the selected key. With no key selected the key option is
 * disabled, with a link to the account picker.
 */
export function ViewingAsBar({
  mode,
  onMode,
  alias,
  onPickKey,
  busy,
}: {
  mode: ViewMode;
  onMode: (mode: ViewMode) => void;
  /** The selected key's name, or `null` when none is selected. */
  alias: string | null;
  onPickKey: () => void;
  busy?: boolean;
}) {
  return (
    <Stack gap={6} data-testid="viewing-as">
      <Group gap="sm" wrap="wrap">
        <Text size="sm" fw={600}>
          Viewing as
        </Text>
        <SegmentedControl
          value={mode}
          onChange={(v) => onMode(v as ViewMode)}
          data={[
            {
              value: 'public',
              label: (
                <Group gap={6} wrap="nowrap">
                  <IconEye size={14} />
                  <span>Observer (no key)</span>
                </Group>
              ),
            },
            {
              value: 'key',
              disabled: alias === null,
              label: (
                <Group gap={6} wrap="nowrap">
                  <IconKey size={14} />
                  <span>{alias ?? 'Your key'}</span>
                </Group>
              ),
            },
          ]}
        />
        {alias === null && (
          <Anchor component="button" size="sm" onClick={onPickKey}>
            Select a confidential account to compare
          </Anchor>
        )}
        {busy && (
          <Text size="xs" c="dimmed">
            Reading with the key…
          </Text>
        )}
      </Group>
      <Text size="sm" data-testid="observer-lead">
        {OBSERVER_COPY.lead}
      </Text>
    </Stack>
  );
}
