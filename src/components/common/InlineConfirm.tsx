import { Alert, Button, Group, Text } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import type { ReactNode } from 'react';

export interface InlineConfirmProps {
  text: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  /** Leave out for a confirmation with nothing to cancel. */
  onCancel?: () => void;
  /** Default "Cancel". */
  cancelLabel?: string;
  /** Default `red`. */
  color?: string;
  /** The action is running: the confirm button spins and cancel is disabled. */
  busy?: boolean;
  /** The confirm button only. */
  disabled?: boolean;
  /**
   * `row`: the text and both buttons on one line, in a list row.
   * `block`: the text, then the buttons under it.
   * `alert`: an alert of `color` whose title is the text, with the buttons in it.
   */
  layout?: 'row' | 'block' | 'alert';
  testId?: string;
}

/** A confirmation inside a list row or a card, where a dialog would be too much. */
export function InlineConfirm({
  text,
  confirmLabel,
  onConfirm,
  onCancel,
  cancelLabel = 'Cancel',
  color = 'red',
  busy = false,
  disabled = false,
  layout = 'row',
  testId,
}: InlineConfirmProps) {
  const buttons = (
    <>
      <Button
        size="xs"
        color={color}
        loading={busy}
        disabled={disabled}
        onClick={onConfirm}
      >
        {confirmLabel}
      </Button>
      {onCancel && (
        <Button size="xs" variant="default" disabled={busy} onClick={onCancel}>
          {cancelLabel}
        </Button>
      )}
    </>
  );
  if (layout === 'alert') {
    return (
      <Alert
        color={color}
        icon={<IconAlertCircle size={16} />}
        title={text}
        data-testid={testId}
      >
        <Group gap="xs" mt="xs">
          {buttons}
        </Group>
      </Alert>
    );
  }
  if (layout === 'block') {
    return (
      <>
        <Text size="sm">{text}</Text>
        <Group data-testid={testId}>{buttons}</Group>
      </>
    );
  }
  return (
    <Group gap="xs" data-testid={testId}>
      <Text size="sm">{text}</Text>
      {buttons}
    </Group>
  );
}
