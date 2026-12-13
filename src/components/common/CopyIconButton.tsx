import type { MantineSize } from '@mantine/core';
import { ActionIcon, CopyButton, Tooltip } from '@mantine/core';
import { IconCheck, IconCopy } from '@tabler/icons-react';

/** Icon size for an action icon size: a number as given, `xs` 14, anything else 16. */
function iconSizeOf(size: MantineSize | number | undefined): number {
  if (typeof size === 'number') return size;
  return size === 'xs' ? 14 : 16;
}

/**
 * The copy-to-clipboard icon: a check for a moment after copying. `label` is the tooltip and the
 * accessible name ("Copy" by default). The click does not reach the row or card around it.
 */
export function CopyIconButton({
  value,
  label = 'Copy',
  size,
  timeout = 1000,
  onCopied,
}: {
  value: string;
  label?: string;
  size?: MantineSize | number;
  timeout?: number;
  /** Called after each copy (e.g. to show a notification). */
  onCopied?: () => void;
}) {
  const iconSize = iconSizeOf(size);
  return (
    <CopyButton value={value} timeout={timeout}>
      {({ copied, copy }) => (
        <Tooltip label={copied ? 'Copied' : label} withArrow>
          <ActionIcon
            size={size}
            variant="subtle"
            color={copied ? 'teal' : 'gray'}
            aria-label={label}
            onClick={(event) => {
              event.stopPropagation();
              copy();
              onCopied?.();
            }}
          >
            {copied ? (
              <IconCheck size={iconSize} />
            ) : (
              <IconCopy size={iconSize} />
            )}
          </ActionIcon>
        </Tooltip>
      )}
    </CopyButton>
  );
}
