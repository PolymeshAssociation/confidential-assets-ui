import { Stack, Text } from '@mantine/core';
import { IconCheck } from '@tabler/icons-react';
import type { ReactNode } from 'react';

/** A dialog's last step after its transaction went in: a check, the title, then the details. */
export function SuccessBody({
  title,
  subtitle,
  children,
  testId,
}: {
  title: ReactNode;
  /** One dimmed line under the title. */
  subtitle?: ReactNode;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <Stack align="center" py={40} gap="lg" data-testid={testId}>
      <IconCheck size={64} color="green" stroke={1.5} />
      <div style={{ textAlign: 'center' }}>
        <Text size="lg" fw={500}>
          {title}
        </Text>
        {subtitle && (
          <Text size="sm" c="dimmed" mt="xs">
            {subtitle}
          </Text>
        )}
      </div>
      {children}
    </Stack>
  );
}
