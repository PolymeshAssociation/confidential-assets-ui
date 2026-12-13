import { Box, Loader, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';

/**
 * A dialog's step while its transaction is built and sent: a loader, the progress line (a
 * string is shown small and dimmed), an optional hint under it, and anything below at full
 * width.
 */
export function ProcessingBody({
  message,
  hint,
  children,
}: {
  message: ReactNode;
  hint?: string;
  children?: ReactNode;
}) {
  return (
    <Stack align="center" py={40}>
      <Loader size="lg" />
      {typeof message === 'string' ? (
        <Text size="sm" c="dimmed" ta="center">
          {message}
        </Text>
      ) : (
        message
      )}
      {hint && (
        <Text size="xs" c="dimmed" ta="center" maw={400}>
          {hint}
        </Text>
      )}
      {children && <Box w="100%">{children}</Box>}
    </Stack>
  );
}
