/**
 * The progress toast of one provider operation: shown loading when it starts, updated with each
 * step, and closed with its outcome. A cancelled password prompt hides it (`cancel`): a
 * deliberate cancel is not a failure.
 */

import { notifications } from '@mantine/notifications';
import type { FailureNotice } from './failureNotice';

export interface OperationToast {
  /** `<idPrefix>-<Date.now()>`, taken when the operation started. */
  readonly id: string;
  /** A step: the message, and the title when given. */
  progress(message: string, title?: string): void;
  /** The outcome: green and closing after 5 s unless `color` or `autoClose` says otherwise. */
  succeed(n: {
    title: string;
    message: string;
    color?: string;
    autoClose?: number;
  }): void;
  /** A failure: it stays until closed unless `autoClose` is set. */
  fail(n: FailureNotice): void;
  /** Hides the toast (a cancelled password prompt). */
  cancel(): void;
}

/**
 * Shows the loading toast of an operation. `silent` (the caller shows its own progress) shows
 * nothing and makes `progress`, `succeed` and `fail` do nothing.
 */
export function startOperationToast(opts: {
  idPrefix: string;
  title: string;
  message: string;
  silent?: boolean;
}): OperationToast {
  const id = `${opts.idPrefix}-${Date.now()}`;
  const silent = opts.silent ?? false;
  if (!silent) {
    notifications.show({
      id,
      loading: true,
      title: opts.title,
      message: opts.message,
      autoClose: false,
    });
  }
  return {
    id,
    progress(message, title) {
      if (silent) return;
      notifications.update({
        id,
        ...(title !== undefined ? { title } : {}),
        message,
      });
    },
    succeed(n) {
      if (silent) return;
      notifications.update({
        id,
        loading: false,
        title: n.title,
        message: n.message,
        color: n.color ?? 'green',
        autoClose: n.autoClose ?? 5000,
      });
    },
    fail(n) {
      if (silent) return;
      notifications.update({
        id,
        loading: false,
        title: n.title,
        message: n.message,
        color: n.color,
        autoClose: n.autoClose ?? false,
      });
    },
    cancel() {
      notifications.hide(id);
    },
  };
}
