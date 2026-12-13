import { RoleBadge } from '@/components/status';
import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import { useAsset } from '@/hooks/useAsset';
import { usePolymesh } from '@/hooks/usePolymesh';
import type { KeyHolderAsset } from '@/services/confidential/keyHolderAssets';
import { queryKeyHolderAssets } from '@/services/confidential/keyHolderAssets';
import { getErrorMessage } from '@/utils/error';
import { Card, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { useEffect, useState } from 'react';
import { OVERSIGHT_COPY } from './oversightCopy';

/**
 * The selected key's public keys, and the assets that name it now as auditor or mediator, read
 * from public chain storage (`confidentialAssets.keys`, `details`).
 */
export function OversightRolesCard({
  accountPublicKey,
  encryptionPublicKey,
}: {
  accountPublicKey: string;
  encryptionPublicKey: string;
}) {
  const { polkadotApi } = usePolymesh();
  const { assetDetailsMap, ensureAssetDetails } = useAsset();
  const [assets, setAssets] = useState<KeyHolderAsset[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!polkadotApi) return;
    let live = true;
    setAssets(null);
    setError(null);
    queryKeyHolderAssets(polkadotApi, { accountPublicKey, encryptionPublicKey })
      .then(async (found) => {
        await ensureAssetDetails(found.map((a) => String(a.assetId)));
        if (live) setAssets(found);
      })
      .catch((e: unknown) => live && setError(getErrorMessage(e)));
    return () => {
      live = false;
    };
    // ensureAssetDetails is stable enough; a new key or chain re-reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polkadotApi, accountPublicKey, encryptionPublicKey]);

  return (
    <Card withBorder padding="md" radius="md" data-testid="oversight-roles">
      <Stack gap="xs">
        <Title order={4}>This key&apos;s roles</Title>
        <Group gap="xs">
          <Text size="xs" c="dimmed">
            Account key
          </Text>
          <TruncatedWithCopy value={accountPublicKey} size="xs" />
          <Text size="xs" c="dimmed">
            Encryption key
          </Text>
          <TruncatedWithCopy value={encryptionPublicKey} size="xs" />
        </Group>
        {error && (
          <Text size="sm" c="red">
            {error}
          </Text>
        )}
        {!assets && !error && <Loader size="xs" />}
        {assets && assets.length === 0 && (
          <Text size="sm" data-testid="oversight-no-roles">
            {OVERSIGHT_COPY.noRoles}
          </Text>
        )}
        {assets && assets.length > 0 && (
          <Group gap="xs">
            {assets.map((a) => {
              const d = assetDetailsMap.get(String(a.assetId));
              return (
                <RoleBadge
                  key={a.assetId}
                  role={a.role}
                  textTransform="none"
                  label={`${a.role === 'mediator' ? 'Mediator' : 'Auditor'}: ${d?.name ? `${d.name} (ID ${a.assetId})` : `asset ${a.assetId}`}`}
                />
              );
            })}
          </Group>
        )}
        <Text size="xs" c="dimmed">
          {OVERSIGHT_COPY.rolesPublic}
        </Text>
        <Text size="xs" c="dimmed">
          {OVERSIGHT_COPY.rotation}
        </Text>
      </Stack>
    </Card>
  );
}
