import { derivationPath } from '@/services/confidential/keyManager';
import { Code, Group, Text, Tooltip } from '@mantine/core';
import { NO_PATH_LABEL, NO_PATH_TOOLTIP } from './addAccountCopy';

/**
 * Where a key came from: the account index and derivation path for keys derived from a
 * recovery phrase, or "No derivation path" for a key imported from a secret key or from a key
 * file that records no path.
 */
export function KeyDerivation({
  account,
  compact = false,
}: {
  account: number | null;
  /** The path only (it holds the account index), small and dimmed: for the table. */
  compact?: boolean;
}) {
  if (account === null) {
    return (
      <Tooltip label={NO_PATH_TOOLTIP} multiline w={260}>
        <Text
          size={compact ? 'xs' : 'sm'}
          c="dimmed"
          style={{ whiteSpace: 'nowrap' }}
          data-testid="key-no-derivation-path"
        >
          {NO_PATH_LABEL}
        </Text>
      </Tooltip>
    );
  }
  if (compact) {
    return (
      <Tooltip label={`Account index ${account}`}>
        <Text
          size="xs"
          c="dimmed"
          ff="monospace"
          style={{ whiteSpace: 'nowrap' }}
        >
          {derivationPath(account)}
        </Text>
      </Tooltip>
    );
  }
  return (
    <Group gap={6} wrap="nowrap">
      <Text size="sm" style={{ whiteSpace: 'nowrap' }}>
        Account {account}
      </Text>
      <Code style={{ whiteSpace: 'nowrap' }}>{derivationPath(account)}</Code>
    </Group>
  );
}
