import { usePolymesh } from '@/hooks/usePolymesh';
import type { FreezeOrigin } from '@/services/confidential/setAssetFrozen';
import type { AssetDetails } from '@/types/asset';
import { plural } from '@/utils/formatText';
import { Button, Group, Paper, Stack, Text } from '@mantine/core';
import {
  IconSnowflake,
  IconSnowflakeOff,
  IconUsers,
} from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { EditAssetKeysModal } from './EditAssetKeysModal';
import { FreezeAssetModal } from './FreezeAssetModal';
import {
  ASSET_ADMIN_PUBLIC_TEXT,
  freezeControl,
  freezeStateText,
  isAssetOwner,
} from './assetAdminView';

interface AssetAdminSectionProps {
  asset: AssetDetails;
  /** Who froze the asset; undefined: not known. */
  frozenBy: FreezeOrigin | null | undefined;
  /** Called after an action reached the chain: read the asset again. */
  onChanged: () => void;
  /**
   * Called with true while one of its modals is open. Mantine closes every open modal
   * and drawer on Escape, so the drawer around this block ignores Escape meanwhile.
   */
  onModalOpenChange?: (open: boolean) => void;
}

/**
 * The owner's "Administration" block of the asset details drawer: freeze or unfreeze
 * transfers, and the asset's auditors and mediators. Nothing for anyone else.
 */
export function AssetAdminSection({
  asset,
  frozenBy,
  onChanged,
  onModalOpenChange,
}: AssetAdminSectionProps) {
  const { accountIdentity, selectedAccount } = usePolymesh();
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  // The action as it was when the modal opened: the live state flips once it lands.
  const [freezeTarget, setFreezeTarget] = useState(true);
  const modalOpen = freezeOpen || keysOpen;
  useEffect(() => {
    if (!modalOpen) return;
    onModalOpenChange?.(true);
    return () => onModalOpenChange?.(false);
  }, [modalOpen, onModalOpenChange]);
  if (!isAssetOwner(accountIdentity, asset.ownerDid)) return null;

  const control = freezeControl({ frozenBy, hasSigner: !!selectedAccount });
  const freezing = control.kind === 'freeze';

  return (
    <div data-testid="asset-admin">
      <Text size="sm" fw={600} mb="xs">
        Administration
      </Text>
      <Paper withBorder p="sm">
        <Stack gap="sm">
          <Group
            justify="space-between"
            wrap="wrap"
            gap="xs"
            align="flex-start"
          >
            <div>
              <Text size="sm" fw={500}>
                Transfers
              </Text>
              <Text size="xs" c="dimmed" data-testid="asset-admin-freeze-state">
                {freezeStateText(frozenBy)}
              </Text>
            </div>
            {control.kind === 'freeze' || control.kind === 'unfreeze' ? (
              <Button
                size="xs"
                variant="light"
                color={freezing ? 'blue' : 'green'}
                leftSection={
                  freezing ? (
                    <IconSnowflake size={14} />
                  ) : (
                    <IconSnowflakeOff size={14} />
                  )
                }
                onClick={() => {
                  setFreezeTarget(freezing);
                  setFreezeOpen(true);
                }}
                data-testid="asset-admin-freeze-button"
              >
                {freezing ? 'Freeze transfers' : 'Unfreeze transfers'}
              </Button>
            ) : (
              <Text
                size="xs"
                c="dimmed"
                maw={260}
                ta="right"
                data-testid="asset-admin-freeze-reason"
              >
                {control.reason}
              </Text>
            )}
          </Group>
          <Group
            justify="space-between"
            wrap="wrap"
            gap="xs"
            align="flex-start"
          >
            <div>
              <Text size="sm" fw={500}>
                Auditors and mediators
              </Text>
              <Text size="xs" c="dimmed">
                {plural(asset.auditors.length, 'auditor')},{' '}
                {plural(asset.mediators.length, 'mediator')}
              </Text>
            </div>
            <Button
              size="xs"
              variant="light"
              leftSection={<IconUsers size={14} />}
              onClick={() => setKeysOpen(true)}
              data-testid="asset-admin-keys-button"
            >
              Change auditors and mediators
            </Button>
          </Group>
        </Stack>
      </Paper>
      <Text size="xs" c="dimmed" mt="xs">
        {ASSET_ADMIN_PUBLIC_TEXT}
      </Text>
      <FreezeAssetModal
        opened={freezeOpen}
        onClose={() => setFreezeOpen(false)}
        assetId={asset.assetId}
        assetName={asset.name || `asset ${asset.assetId}`}
        frozen={freezeTarget}
        onDone={onChanged}
      />
      <EditAssetKeysModal
        opened={keysOpen}
        onClose={() => setKeysOpen(false)}
        assetId={asset.assetId}
        assetName={asset.name || `asset ${asset.assetId}`}
        onDone={onChanged}
      />
    </div>
  );
}
