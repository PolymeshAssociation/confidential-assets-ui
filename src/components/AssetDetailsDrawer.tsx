import { AssetActivitySection } from '@/components/activity/AssetActivitySection';
import { SessionChainRecords } from '@/components/chain';
import { SectionLabel } from '@/components/common/SectionLabel';
import { STATE_IN_USE_MESSAGE } from '@/components/settlement/settlementForm';
import { useAsset } from '@/hooks/useAsset';
import { useBlockTimeMs } from '@/hooks/useBlockTimeMs';
import { useAssetRootMaxAgeMs } from '@/hooks/useChainLimits';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useStateLocks } from '@/hooks/useStateLocks';
import { accountStateMessage } from '@/services/confidential/helpers';
import type { AssetDetails } from '@/types/asset';
import { formatAmount } from '@/utils/tokenAmount';
import {
  Anchor,
  Divider,
  Drawer,
  Grid,
  Group,
  Stack,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { IconCoin } from '@tabler/icons-react';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { StateHealthPanel } from './StateHealthPanel';
import { TruncatedWithCopy } from './TruncatedWithCopy';
import { AssetAdminSection } from './asset-admin/AssetAdminSection';
import { FrozenBadge } from './asset-admin/FrozenBadge';
import {
  FREEZE_UNKNOWN_TEXT,
  freezeStatusLines,
  isAssetOwner,
} from './asset-admin/assetAdminView';
import { DrawerRecovery } from './recovery/DrawerRecovery';
import { useWithdrawHandedOver } from './settlement/draft/useWithdrawHandedOver';

interface AssetDetailsDrawerProps {
  opened: boolean;
  onClose: () => void;
  assetId: string | null;
}

export const AssetDetailsDrawer: React.FC<AssetDetailsDrawerProps> = ({
  opened,
  onClose,
  assetId,
}) => {
  const {
    getAssetDetails,
    registeredAssets,
    stateHealth,
    checkingStateHealth,
    checkStateHealth,
    freezeStates,
  } = useAsset();
  const rootMaxAgeMs = useAssetRootMaxAgeMs();
  const { selectedKey } = useConfidentialKey();
  const { accountIdentity } = usePolymesh();
  const isStateLocked = useStateLocks();
  const blockTimeMs = useBlockTimeMs();
  // The held asset's saved state, when it decoded: its health is shown for every such state.
  const held = registeredAssets.find((a) => a.assetId === assetId);
  const showHealth =
    !!held?.stateStatus &&
    !['unsupported', 'unreadable', 'missing'].includes(held.stateStatus);
  // A state recovery can rebuild: missing, from an older version, unreadable, or stale.
  const recoverable =
    !!held?.stateStatus &&
    ['missing', 'unsupported', 'unreadable', 'stale'].includes(
      held.stateStatus,
    );
  const [recoverOpen, setRecoverOpen] = useState(false);
  const withdrawHandedOver = useWithdrawHandedOver();
  // Another asset in the drawer: its own dialog starts closed.
  useEffect(() => setRecoverOpen(false), [assetId]);
  const [asset, setAsset] = useState<AssetDetails | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  // Bumped to read the asset again (after an administration action), without the loader.
  const [reloads, setReloads] = useState(0);
  // Escape in an Administration modal would otherwise close this drawer as well.
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const reload = useCallback(() => setReloads((n) => n + 1), []);
  const reloadsRef = useRef(reloads);

  // Fetch asset details when drawer opens or assetId changes. Always from the chain: the keys
  // and the freeze state may have changed since the asset was cached.
  useEffect(() => {
    if (!opened || !assetId) {
      setAsset(null);
      return;
    }

    let cancelled = false;
    const silent = reloadsRef.current !== reloads;
    reloadsRef.current = reloads;

    const fetchAsset = async () => {
      if (!silent) setIsLoading(true);
      try {
        const details = await getAssetDetails(assetId, true);
        if (!cancelled) {
          setAsset(details);
        }
      } catch (err) {
        console.error('[AssetDetailsDrawer] Failed to fetch asset:', err);
        if (!cancelled) {
          setAsset(null);
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    fetchAsset();

    return () => {
      cancelled = true;
    };
  }, [opened, assetId, getAssetDetails, reloads]);

  // Who froze the asset: live for owned and registered assets, else as read on open.
  const frozenBy =
    asset && freezeStates.has(asset.assetId)
      ? freezeStates.get(asset.assetId)
      : asset?.frozenBy;
  // Format token amounts with proper decimals
  const formattedBalance = useMemo(
    () =>
      asset?.balance !== undefined
        ? formatAmount(asset.balance, asset.decimals ?? 0)
        : undefined,
    [asset?.balance, asset?.decimals],
  );

  const formattedTotalSupply = useMemo(
    () => (asset ? formatAmount(asset.totalSupply, asset.decimals ?? 0) : '0'),
    [asset],
  );

  // Extract additional metadata fields (excluding standard asset properties)
  const additionalMetadata = useMemo(() => {
    if (!asset?.metadata) return null;

    const standardFields = ['assetType', 'assetSubType', 'description'];
    const entries = Object.entries(asset.metadata).filter(
      ([key]) => !standardFields.includes(key) && asset.metadata![key] != null,
    );

    return entries.length > 0 ? Object.fromEntries(entries) : null;
  }, [asset?.metadata]);

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      closeOnEscape={!adminModalOpen && !recoverOpen}
      title={
        isLoading ? (
          'Loading...'
        ) : !asset ? (
          'Asset not found'
        ) : (
          <Group>
            <ThemeIcon
              size="lg"
              radius="md"
              variant="transparent"
              color="brand"
            >
              <IconCoin size={32} />
            </ThemeIcon>
            <div>
              <Group gap="xs">
                <Title order={4}>{asset.name}</Title>
                <FrozenBadge assetId={asset.assetId} frozenBy={frozenBy} />
              </Group>
              <Text size="xs" c="dimmed">
                {asset.symbol}
              </Text>
            </div>
          </Group>
        )
      }
      padding="xl"
      size="lg"
      position="right"
    >
      {!isLoading && asset && (
        <Stack gap="xl">
          <Grid>
            <Grid.Col span={6}>
              <SectionLabel>Asset ID</SectionLabel>
              <Text size="lg" fw={500}>
                {asset.assetId}
              </Text>
            </Grid.Col>
            <Grid.Col span={6}>
              <SectionLabel>Total supply</SectionLabel>
              <Text size="lg" fw={500}>
                {formattedTotalSupply}
              </Text>
            </Grid.Col>
            {asset.metadata?.assetType && (
              <Grid.Col span={6}>
                <SectionLabel>Asset type</SectionLabel>
                <Text size="lg" fw={500}>
                  {asset.metadata.assetType}
                </Text>
              </Grid.Col>
            )}
            {asset.metadata?.assetSubType && (
              <Grid.Col span={6}>
                <SectionLabel>Asset sub type</SectionLabel>
                <Text size="lg" fw={500}>
                  {asset.metadata.assetSubType}
                </Text>
              </Grid.Col>
            )}
            <Grid.Col span={6}>
              <SectionLabel>Decimals</SectionLabel>
              <Text size="lg" fw={500}>
                {asset.decimals || '0'}
              </Text>
            </Grid.Col>
            {asset.metadata?.description && (
              <Grid.Col span={12}>
                <SectionLabel>Description</SectionLabel>
                <Text size="sm" fw={500}>
                  {asset.metadata.description}
                </Text>
              </Grid.Col>
            )}
            {formattedBalance && (
              <Grid.Col span={6}>
                <SectionLabel>Your balance</SectionLabel>
                <Text size="lg" fw={700} c="brand">
                  {formattedBalance}
                </Text>
              </Grid.Col>
            )}
          </Grid>

          {showHealth && held?.stateStatus && (
            <>
              <Divider />
              <div>
                <Text size="sm" fw={600} mb="xs">
                  State health
                </Text>
                <StateHealthPanel
                  status={held.stateStatus}
                  health={stateHealth.get(held.assetId)}
                  stored={held.stateHashes}
                  blockTimeMs={blockTimeMs}
                  checking={checkingStateHealth.has(held.assetId)}
                  disabledReason={
                    isStateLocked(selectedKey?.publicKey, held.assetId)
                      ? STATE_IN_USE_MESSAGE
                      : undefined
                  }
                  onCheckNow={() => void checkStateHealth([held.assetId])}
                  handedOver={held.handedOver}
                  onWithdraw={
                    held.handedOver
                      ? () => withdrawHandedOver(held.assetId, held.handedOver!)
                      : undefined
                  }
                />
              </div>
            </>
          )}

          {recoverable && held && !showHealth && (
            <>
              <Divider />
              <Text size="sm" fw={600}>
                State health
              </Text>
              <Text size="xs" c="yellow.8">
                {accountStateMessage(held.stateStatus)}
              </Text>
            </>
          )}
          {assetId && (held || recoverOpen) && (
            <DrawerRecovery
              assetId={assetId}
              recoverable={recoverable}
              locked={isStateLocked(selectedKey?.publicKey, assetId)}
              open={recoverOpen}
              onOpenChange={setRecoverOpen}
            />
          )}

          {held && (
            <>
              <Divider />
              <AssetActivitySection
                assetId={held.assetId}
                decimals={asset.decimals ?? 0}
                local={
                  held.stateHashes?.commitment
                    ? {
                        commitment: held.stateHashes.commitment,
                        hasPending: !!held.stateHashes.pendingCommitment,
                      }
                    : null
                }
                onCheckState={() => void checkStateHealth([held.assetId])}
              />
            </>
          )}

          <SessionChainRecords
            scope={{ assetId: asset.assetId }}
            title="Your transactions on this asset (this session)"
          />

          {(frozenBy === undefined ||
            frozenBy === 'Issuer' ||
            frozenBy === 'Root') && (
            <>
              <Divider />
              <div data-testid="asset-freeze-status">
                <Group gap="xs" mb="xs">
                  <Text size="sm" fw={600}>
                    Status
                  </Text>
                  <FrozenBadge assetId={asset.assetId} frozenBy={frozenBy} />
                </Group>
                {frozenBy === undefined ? (
                  <Text size="sm" c="dimmed">
                    {FREEZE_UNKNOWN_TEXT}{' '}
                    <Anchor component="button" size="sm" onClick={reload}>
                      Retry
                    </Anchor>
                  </Text>
                ) : (
                  rootMaxAgeMs !== null && (
                    <Stack gap={4}>
                      {freezeStatusLines(frozenBy, rootMaxAgeMs).map((line) => (
                        <Text key={line} size="sm">
                          {line}
                        </Text>
                      ))}
                    </Stack>
                  )
                )}
              </div>
            </>
          )}

          {isAssetOwner(accountIdentity, asset.ownerDid) && (
            <>
              <Divider />
              <AssetAdminSection
                asset={asset}
                frozenBy={frozenBy}
                onChanged={reload}
                onModalOpenChange={setAdminModalOpen}
              />
            </>
          )}

          <Divider />

          <div>
            <Text size="sm" fw={600} mb="xs">
              Parties
            </Text>
            <Stack gap="md">
              <Group justify="space-between">
                <Text size="sm" c="dimmed">
                  Owner
                </Text>
                <TruncatedWithCopy value={asset.ownerDid} />
              </Group>
              {asset.auditors && asset.auditors.length > 0 && (
                <>
                  <Group justify="space-between" align="flex-start">
                    <Text size="sm" c="dimmed">
                      Auditors ({asset.auditors.length})
                    </Text>
                    <Stack gap="xs" align="flex-end">
                      {asset.auditors.map((auditor, index) => (
                        <TruncatedWithCopy key={index} value={auditor} />
                      ))}
                    </Stack>
                  </Group>
                </>
              )}
              {asset.mediators && asset.mediators.length > 0 && (
                <>
                  <Group justify="space-between" align="flex-start">
                    <Text size="sm" c="dimmed">
                      Mediators ({asset.mediators.length})
                    </Text>
                    <Stack gap="xs" align="flex-end">
                      {asset.mediators.map((mediator, index) => (
                        <TruncatedWithCopy key={index} value={mediator} />
                      ))}
                    </Stack>
                  </Group>
                </>
              )}
            </Stack>
          </div>

          {additionalMetadata && (
            <>
              <Divider />
              <div>
                <Text size="sm" fw={600} mb="xs">
                  Additional details
                </Text>
                <Grid>
                  {Object.entries(additionalMetadata).map(([key, value]) => (
                    <Grid.Col span={6} key={key}>
                      <Text size="xs" c="dimmed" tt="capitalize">
                        {key.replace(/([A-Z])/g, ' $1').trim()}
                      </Text>
                      <Text size="sm" style={{ wordBreak: 'break-word' }}>
                        {String(value)}
                      </Text>
                    </Grid.Col>
                  ))}
                </Grid>
              </div>
            </>
          )}
        </Stack>
      )}
    </Drawer>
  );
};
