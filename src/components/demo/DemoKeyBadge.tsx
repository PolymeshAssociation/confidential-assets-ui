import { DEMO_KEY_REFUSED, isDemoKey } from '@/config/demoKeys';
import { Badge, Text, Tooltip } from '@mantine/core';

/** "Demo key" on a key of the guided demo; red, with the reason, where it is refused. */
export function DemoKeyBadge({
  publicKey,
  refused,
}: {
  publicKey: string;
  refused: boolean;
}) {
  if (!isDemoKey(publicKey)) return null;
  return (
    <Tooltip
      label={
        refused
          ? DEMO_KEY_REFUSED
          : 'A key of the guided demo. Its recovery phrase is public: use it on a local development chain only.'
      }
      multiline
      w={280}
      withArrow
    >
      <Badge color={refused ? 'red' : 'grape'} data-testid="demo-key-badge">
        Demo key
      </Badge>
    </Tooltip>
  );
}

/** The line on a demo key's card where it can't be used. */
export function DemoKeyRefusedNote({
  publicKey,
  refused,
}: {
  publicKey: string;
  refused: boolean;
}) {
  if (!refused || !isDemoKey(publicKey)) return null;
  return (
    <Text size="xs" c="red" data-testid="demo-key-refused">
      {DEMO_KEY_REFUSED}
    </Text>
  );
}
