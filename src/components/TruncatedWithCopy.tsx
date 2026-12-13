import { CopyIconButton } from '@/components/common/CopyIconButton';
import { shortenHex } from '@/utils/shortenHex';
import type { MantineSize } from '@mantine/core';
import { Group, Text } from '@mantine/core';

interface TruncatedWithCopyProps {
  value: string;
  label?: string;
  size?: MantineSize | (string & {}) | number;
}

const ICON_SIZES: Record<string, number> = {
  xs: 14,
  sm: 16,
  md: 18,
  lg: 20,
  xl: 24,
};

function getIconSize(size: MantineSize | (string & {}) | number): number {
  if (typeof size === 'number') {
    return Math.max(10, Math.floor(size * 1.2));
  }

  if (typeof size === 'string' && size in ICON_SIZES) {
    return ICON_SIZES[size];
  }

  return 14; // Default fallback
}

/** A value shortened to its first and last six digits (`0x123456…abcdef`), with a copy button. */
export function TruncatedWithCopy({
  value,
  label,
  size = 'xs',
}: TruncatedWithCopyProps) {
  const iconSize = getIconSize(size);

  const textProps =
    typeof size === 'number'
      ? { style: { fontSize: size, fontFamily: 'monospace' } }
      : { size: size as MantineSize, style: { fontFamily: 'monospace' } };

  const labelProps =
    typeof size === 'number'
      ? { style: { fontSize: size } }
      : { size: size as MantineSize };

  return (
    <Group gap="xs" wrap="nowrap">
      {label && (
        <Text c="dimmed" {...labelProps}>
          {label}:
        </Text>
      )}
      <Text {...textProps}>{shortenHex(value, { head: 6, tail: 6 })}</Text>
      <CopyIconButton
        value={value}
        label={`Copy${label ? ` ${label}` : ''}`}
        size={iconSize}
      />
    </Group>
  );
}
