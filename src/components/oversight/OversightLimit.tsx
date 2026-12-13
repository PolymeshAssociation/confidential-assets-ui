import { useKeyHolderBounds } from '@/hooks/useKeyHolderBounds';
import type { MaxAmountMode } from '@/services/storage/oversightSettings';
import { parseCustomAmount } from '@/services/storage/oversightSettings';
import {
  Button,
  Collapse,
  Group,
  Radio,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { useState } from 'react';
import { LIMIT_MODES, OVERSIGHT_COPY } from './oversightCopy';

/** The largest-amount setting of the selected key, with why it exists. */
export function OversightLimit() {
  const { setting, setSetting } = useKeyHolderBounds();
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(setting.custom ?? '');
  // "A number I enter" picked before a valid number is typed: shown, not saved yet, so the
  // limit in use stays the previous one until Save.
  const [draftCustom, setDraftCustom] = useState(false);
  const customValid = parseCustomAmount(custom) !== null;
  const shownMode: MaxAmountMode = draftCustom ? 'custom' : setting.mode;

  const choose = (mode: MaxAmountMode) => {
    if (mode === 'custom' && !customValid) {
      setDraftCustom(true);
      return;
    }
    setDraftCustom(false);
    setSetting(mode === 'custom' ? { mode, custom: custom.trim() } : { mode });
  };

  return (
    <Stack gap={4} data-testid="oversight-limit">
      <Group gap="xs">
        <Text size="sm">
          Amount limit: {LIMIT_MODES[setting.mode]}
          {setting.mode === 'custom' ? `: ${setting.custom}` : ''}
        </Text>
        <Button
          size="compact-xs"
          variant="subtle"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? 'Close' : 'Change'}
        </Button>
      </Group>
      <Collapse in={open}>
        <Stack gap="xs" pt={4}>
          <Radio.Group
            value={shownMode}
            onChange={(v) => choose(v as MaxAmountMode)}
          >
            <Stack gap={6}>
              <Radio value="supply" label={LIMIT_MODES.supply} />
              <Radio value="custom" label={LIMIT_MODES.custom} />
              <Radio value="none" label={LIMIT_MODES.none} />
            </Stack>
          </Radio.Group>
          {shownMode === 'custom' && (
            <Group gap="xs" align="flex-end">
              <TextInput
                size="xs"
                label="Largest amount (smallest unit)"
                value={custom}
                onChange={(e) => setCustom(e.currentTarget.value)}
                error={
                  custom && !customValid
                    ? 'A whole number up to 2^48 − 1'
                    : undefined
                }
              />
              <Button
                size="xs"
                disabled={!customValid}
                onClick={() => {
                  setDraftCustom(false);
                  setSetting({ mode: 'custom', custom: custom.trim() });
                }}
              >
                Save
              </Button>
            </Group>
          )}
          <Text size="xs" c="dimmed">
            {OVERSIGHT_COPY.limitSearch}
          </Text>
          <Text size="xs" c="dimmed">
            {OVERSIGHT_COPY.limitSlow}
          </Text>
        </Stack>
      </Collapse>
    </Stack>
  );
}
