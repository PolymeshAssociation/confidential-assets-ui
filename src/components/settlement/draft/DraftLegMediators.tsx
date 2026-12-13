import { TruncatedKey } from '@/components/TruncatedKey';
import { RoleBadge } from '@/components/status';
import type { AssetMediator } from '@/services/confidential/assetKeys';
import type { RoleLookup } from '@/types/lookup';
import { sameHex } from '@/utils/hex';
import { Button, Group, Paper, Stack, Text } from '@mantine/core';
import { PartyAccountView } from '../details/PartyAccountView';
import {
  ASSET_MEDIATORS_NOW,
  MEDIATORS_READ_FAILED,
  MEDIATOR_SHARED_KEY,
} from '../draftCopy';
import type { PartyView } from '../legActions';

/**
 * The mediators of a decrypted draft leg's asset (`useAssetMediators`): each by its name, account
 * and identity when it has an encryption key of its own, marked when it is the selected key.
 */
export function DraftLegMediators({
  mediators,
  selfAccount,
  partyOf,
  onRetryLookup,
  onRetry,
}: {
  /** The asset's mediators; `ready` with `undefined` when the read has no entry for it. */
  mediators: RoleLookup<AssetMediator[] | undefined>;
  /** The selected key's account public key. */
  selfAccount: string | null;
  partyOf: (encryptionKey: string | null) => PartyView;
  onRetryLookup: (encryptionKey: string) => void;
  onRetry: () => void;
}) {
  const list = mediators.state === 'ready' ? (mediators.value ?? []) : null;
  return (
    <Stack gap={4} data-testid="draft-leg-mediators">
      <Text size="xs" c="dimmed">
        Mediators
      </Text>
      {mediators.state === 'failed' ? (
        <Group gap="xs">
          <Text size="sm">{MEDIATORS_READ_FAILED}</Text>
          <Button variant="subtle" size="compact-xs" onClick={onRetry}>
            Retry
          </Button>
        </Group>
      ) : list === null ? (
        <Text size="sm" c="dimmed">
          Reading the asset’s mediators…
        </Text>
      ) : list.length === 0 ? (
        <Text size="sm">None</Text>
      ) : (
        list.map((m, i) => (
          <Paper withBorder p="xs" key={m.accountKey}>
            <Stack gap={4}>
              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  {list.length === 1 ? 'Mediator' : `Mediator ${i + 1}`}
                </Text>
                {selfAccount !== null && sameHex(m.accountKey, selfAccount) && (
                  <RoleBadge role="mediator" label="You" size="xs" />
                )}
              </Group>
              {m.encryptionKey !== null ? (
                <PartyAccountView
                  view={partyOf(m.encryptionKey)}
                  onRetry={onRetryLookup}
                />
              ) : (
                <>
                  <TruncatedKey value={m.accountKey} showCopy />
                  <Text size="xs" c="dimmed">
                    {MEDIATOR_SHARED_KEY}
                  </Text>
                </>
              )}
            </Stack>
          </Paper>
        ))
      )}
      <Text size="xs" c="dimmed">
        {ASSET_MEDIATORS_NOW}
      </Text>
    </Stack>
  );
}
