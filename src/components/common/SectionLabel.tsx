import { SECTION_LABEL_WEIGHT } from '@/config/uiStyle';
import type { TextProps } from '@mantine/core';
import { Text } from '@mantine/core';
import type { ReactNode } from 'react';

/** The small upper-case label above a section or a value. Spacing props pass through. */
export function SectionLabel({
  children,
  ...spacing
}: { children: ReactNode } & Pick<TextProps, 'mb' | 'mt'>) {
  return (
    <Text
      size="xs"
      tt="uppercase"
      c="dimmed"
      fw={SECTION_LABEL_WEIGHT}
      {...spacing}
    >
      {children}
    </Text>
  );
}
