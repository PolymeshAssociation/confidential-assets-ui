import type { MantineSize } from '@mantine/core';
import { modals } from '@mantine/modals';
import type { ReactNode } from 'react';

export interface ConfirmActionOptions {
  title: ReactNode;
  body: ReactNode;
  confirmLabel: string;
  /** Default "Cancel". */
  cancelLabel?: string;
  /** The confirm button's colour (`red` for a deletion). Default: the theme's primary. */
  confirmColor?: string;
  /** The dialog's width. Default: Mantine's. */
  size?: MantineSize;
  /** Runs when the confirm button is pressed, before the dialog closes. */
  onConfirm: () => void | Promise<void>;
}

/** A one-shot "are you sure?" dialog: Cancel, then the confirm button. */
export function confirmAction({
  title,
  body,
  confirmLabel,
  cancelLabel = 'Cancel',
  confirmColor,
  size,
  onConfirm,
}: ConfirmActionOptions): void {
  modals.openConfirmModal({
    title,
    children: body,
    labels: { confirm: confirmLabel, cancel: cancelLabel },
    ...(confirmColor ? { confirmProps: { color: confirmColor } } : {}),
    ...(size ? { size } : {}),
    onConfirm: () => void onConfirm(),
  });
}
