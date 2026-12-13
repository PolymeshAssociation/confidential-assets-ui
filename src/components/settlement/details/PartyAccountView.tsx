import { CopyIconButton } from '@/components/common/CopyIconButton';
import { TruncatedKey } from '@/components/TruncatedKey';
import { shortenHex } from '@/utils/shortenHex';
import { Badge, Button, Group, Stack, Text, Tooltip } from '@mantine/core';
import type { PartyView } from '../legActions';

/** A party of a leg: its account, identity and encryption key, or "Hidden". */
export function PartyAccountView({
  view,
  onRetry,
}: {
  view: PartyView;
  onRetry: (encryptionKey: string) => void;
}) {
  if (view.kind === 'hidden') {
    return (
      <Tooltip label="This leg hides this party from you" withinPortal>
        <Text size="sm" c="dimmed" fs="italic">
          Hidden
        </Text>
      </Tooltip>
    );
  }
  const encryptionLine = (
    <Stack gap={0}>
      <Text size="xs" c="dimmed">
        Encryption key
      </Text>
      <TruncatedKey value={view.encryptionKey} showCopy />
    </Stack>
  );
  if (view.kind === 'notLookedUp') return encryptionLine;
  if (view.kind === 'loading') {
    return (
      <Stack gap={4}>
        <Text size="xs" c="dimmed">
          Looking up account…
        </Text>
        {encryptionLine}
      </Stack>
    );
  }
  if (view.kind === 'failed') {
    return (
      <Stack gap={4}>
        <Group gap="xs">
          <Text size="xs" c="red">
            Account lookup failed
          </Text>
          <Button
            variant="subtle"
            size="compact-xs"
            onClick={() => onRetry(view.encryptionKey)}
          >
            Retry
          </Button>
        </Group>
        {encryptionLine}
      </Stack>
    );
  }
  return (
    <Stack gap={4}>
      <Stack gap={0}>
        <Group gap={6}>
          <Text size="xs" c="dimmed">
            Account
          </Text>
          {view.localName && (
            <Badge size="xs" color="gray">
              {view.localName}
            </Badge>
          )}
        </Group>
        {view.accountPublicKey ? (
          <TruncatedKey value={view.accountPublicKey} showCopy />
        ) : (
          <Text size="sm" c="dimmed">
            No account is registered for this encryption key
          </Text>
        )}
      </Stack>
      {view.accountPublicKey && (
        <Stack gap={0}>
          <Text size="xs" c="dimmed">
            Identity
          </Text>
          {view.did ? (
            <Group gap={4} wrap="nowrap">
              <Text size="sm" ff="monospace" title={view.did}>
                {shortenHex(view.did)}
              </Text>
              <CopyIconButton
                value={view.did}
                label="Copy identity"
                size="xs"
              />
            </Group>
          ) : (
            <Text size="sm" c="dimmed">
              {view.did === null
                ? 'No identity on chain for this account'
                : 'Looking up identity…'}
            </Text>
          )}
        </Stack>
      )}
      {encryptionLine}
    </Stack>
  );
}
