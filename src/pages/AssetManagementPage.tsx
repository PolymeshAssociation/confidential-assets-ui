/**
 * Asset Management Page
 *
 * Main page for creating, viewing, and managing confidential assets
 */

import { RECOVER_TOOLTIP } from '@/components/recovery/recoveryCopy';

import {
  AssetCard,
  AssetDetailsDrawer,
  AssetTable,
  CreateAssetModal,
  MintAssetModal,
  RegisterAssetModal,
  RegisterByAssetIdModal,
} from '@/components';
import {
  ListHeader,
  ListToolbar,
  ViewModeSwitch,
  type FilterSection,
  type SortControlsProps,
} from '@/components/ListToolbar';
import {
  assetTypesOf,
  filterAssets,
  sortAssets,
  type AssetSortField,
} from '@/components/assetList';
import { confirmAction } from '@/components/common/confirmAction';
import { AssetBrowser } from '@/components/indexer/AssetBrowser';
import { RecoveryModal } from '@/components/recovery/RecoveryModal';
import { useWithdrawHandedOver } from '@/components/settlement/draft/useWithdrawHandedOver';
import { STATE_IN_USE_MESSAGE } from '@/components/settlement/settlementForm';
import { useAsset } from '@/hooks/useAsset';
import { useBlockTimeMs } from '@/hooks/useBlockTimeMs';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useListSort } from '@/hooks/useListSort';
import { useStateLocks } from '@/hooks/useStateLocks';
import { accountStateMessage } from '@/services/confidential/helpers';
import type { AssetDetails, DisplayAsset } from '@/types/asset';
import { getErrorMessage } from '@/utils/error';
import { toggleItem } from '@/utils/listItems';
import { formatAmount } from '@/utils/tokenAmount';
import {
  ActionIcon,
  Alert,
  Button,
  Card,
  Container,
  Group,
  LoadingOverlay,
  SimpleGrid,
  Stack,
  Tabs,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconAlertCircle,
  IconArrowBackUp,
  IconBriefcase,
  IconCoin,
  IconCoins,
  IconFilter,
  IconPlus,
  IconRefresh,
  IconRestore,
  IconTrash,
  IconWorldSearch,
} from '@tabler/icons-react';
import { useMemo, useState } from 'react';

const VIEW_MODES = ['grid', 'list'] as const;
const HELD_SORT_OPTIONS: { value: AssetSortField; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'symbol', label: 'Symbol' },
  { value: 'balance', label: 'Balance' },
  { value: 'type', label: 'Type' },
];
const CREATED_SORT_OPTIONS: { value: AssetSortField; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'symbol', label: 'Symbol' },
  { value: 'totalSupply', label: 'Total supply' },
  { value: 'type', label: 'Type' },
];

/** Row statuses that recovery can fix. */
const RECOVERABLE: ReadonlySet<string> = new Set([
  'missing',
  'unsupported',
  'unreadable',
  'stale',
]);

export function AssetManagementPage() {
  const {
    ownedAssets,
    registeredAssets,
    isLoadingOwnedAssets,
    isLoadingRegisteredAssets,
    ownedAssetsLoaded,
    registeredAssetsLoaded,
    error,
    refreshOwnedAssets,
    refreshRegisteredAssets,
    removeAccountState,
    stateHealth,
    checkingStateHealth,
    checkStateHealth,
  } = useAsset();
  const blockTimeMs = useBlockTimeMs();
  const { selectedKey } = useConfidentialKey();
  const withdrawHandedOver = useWithdrawHandedOver();
  const isStateLocked = useStateLocks();
  const [activeTab, setActiveTab] = useState<string | null>('registered');
  const registeredAssetIdSet = useMemo(
    () => new Set(registeredAssets.map((a) => a.assetId)),
    [registeredAssets],
  );
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // Modal states
  const [createModalOpened, setCreateModalOpened] = useState(false);
  const [registerModalOpened, setRegisterModalOpened] = useState(false);
  const [registerByIdModalOpened, setRegisterByIdModalOpened] = useState(false);
  const [mintModalOpened, setMintModalOpened] = useState(false);

  // Selection states
  const [selectedAssetForRegistration, setSelectedAssetForRegistration] =
    useState<{
      assetId: string;
      assetName?: string;
    } | null>(null);
  /** The assets the recovery dialog is open for. */
  const [recoverIds, setRecoverIds] = useState<string[] | null>(null);
  const [selectedAssetForMinting, setSelectedAssetForMinting] = useState<{
    assetId: string;
    assetName?: string;
    decimals?: number;
  } | null>(null);

  // Details Drawer state
  const [detailsDrawerOpened, setDetailsDrawerOpened] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);

  // Filter and sort state
  const [hideZeroBalances, setHideZeroBalances] = useState(false);
  const [assetTypeFilter, setAssetTypeFilter] = useState<string[]>([]);
  const sort = useListSort<AssetSortField>('name', 'asc');

  const handleViewDetails = (assetId: string) => {
    setSelectedAssetId(assetId);
    setDetailsDrawerOpened(true);
  };

  /** Registered assets whose state recovery can fix, for "Recover all". */
  const recoverableIds = registeredAssets
    .filter((a) => a.stateStatus && RECOVERABLE.has(a.stateStatus))
    .map((a) => a.assetId);

  const mapAssetForDisplay = (
    asset: AssetDetails,
    isRegistered: boolean = false,
  ): DisplayAsset => {
    // While the last outcome is unknown the saved balance may be out of date, and a stale
    // state's balance is: show neither as current.
    const balanceNote =
      asset.stateStatus === 'pendingUnknown'
        ? ('Pending' as const)
        : asset.stateStatus === 'stale'
          ? ('Unknown' as const)
          : undefined;
    return {
      name: asset.name || `Asset ${asset.assetId}`,
      symbol: asset.symbol || 'Unknown',
      balance:
        asset.balance !== undefined && !balanceNote
          ? formatAmount(BigInt(asset.balance), asset.decimals ?? 0)
          : undefined,
      ...(balanceNote ? { balanceNote } : {}),
      totalSupply: formatAmount(asset.totalSupply, asset.decimals ?? 0),
      id: asset.assetId,
      decimals: asset.decimals,
      assetType: asset.metadata?.assetType,
      assetSubType: asset.metadata?.assetSubType,
      isRegistered,
      stateStatus: asset.stateStatus,
      canRegisterAgain: asset.canRegisterAgain,
      ...(asset.handedOver ? { handedOver: asset.handedOver } : {}),
      ...(isRegistered
        ? {
            stateHealth: stateHealth.get(asset.assetId),
            checkingStateHealth: checkingStateHealth.has(asset.assetId),
          }
        : {}),
    };
  };

  // Delete a local account state record after the user confirms.
  const confirmRemoveState = (asset: DisplayAsset) => {
    const pending = asset.stateStatus === 'pendingUnknown';
    confirmAction({
      title: `Remove the saved state of ${asset.name}?`,
      body: (
        <Stack gap="xs">
          <Text size="sm">
            This deletes this device's saved account state for asset {asset.id}.
            The registration on chain is not affected. Without a saved state,
            the balance can't be shown or spent until it is recovered from your
            key and the chain (Recover).
          </Text>
          {pending && (
            <Text size="sm" c="red.7" fw={500}>
              The last transaction for this asset may have landed and is still
              being checked. If you remove the state, recovery rebuilds it from
              the chain, but an update this device still holds and that never
              landed is lost.
            </Text>
          )}
        </Stack>
      ),
      confirmLabel: 'Remove',
      confirmColor: 'red',
      onConfirm: () => {
        removeAccountState(asset.id).catch((err: unknown) => {
          notifications.show({
            title: 'Could not remove the saved state',
            message: getErrorMessage(err),
            color: 'red',
          });
        });
      },
    });
  };

  // Row actions for a held asset:
  // - "Recover" for a state that is missing, from an older version, unreadable or stale (rebuilt
  //   from the key and the chain, no transaction); "Register again" for an interrupted
  //   registration that is not on chain;
  // - "Check now" for a state whose last outcome is unknown or that the chain shows as spent;
  // - "Remove" for a saved state that can't be used (an older version, unreadable, an unknown
  //   outcome, or stale).
  const getRegisteredAssetActions = (asset: DisplayAsset) => {
    const busyReason = isStateLocked(selectedKey?.publicKey, asset.id)
      ? STATE_IN_USE_MESSAGE
      : undefined;
    const actions = [];
    // A stale registration state is on chain and already spent: registering again would only
    // rebuild the same spent state.
    if (asset.stateStatus && RECOVERABLE.has(asset.stateStatus)) {
      actions.push({
        label: 'Recover',
        icon: <IconRestore size={16} />,
        variant: 'light' as const,
        disabledReason: busyReason,
        tooltip: RECOVER_TOOLTIP,
        onClick: () => setRecoverIds([asset.id]),
      });
    } else if (asset.canRegisterAgain) {
      actions.push({
        label: 'Register again',
        icon: <IconPlus size={16} />,
        variant: 'light' as const,
        disabledReason: busyReason,
        onClick: () => {
          setSelectedAssetForRegistration({
            assetId: asset.id,
            assetName: asset.name,
          });
          setRegisterModalOpened(true);
        },
      });
    }
    if (
      asset.stateStatus === 'pendingUnknown' ||
      asset.stateStatus === 'stale'
    ) {
      actions.push({
        label: asset.checkingStateHealth ? 'Checking…' : 'Check now',
        icon: <IconRefresh size={16} />,
        variant: 'light' as const,
        disabledReason:
          busyReason ??
          (asset.checkingStateHealth ? 'A check is running.' : undefined),
        onClick: () => void checkStateHealth([asset.id]),
      });
    }
    if (asset.stateStatus === 'pendingUnknown' && asset.handedOver) {
      const handedOver = asset.handedOver;
      actions.push({
        label: 'Withdraw proof',
        icon: <IconArrowBackUp size={16} />,
        color: 'orange',
        variant: 'light' as const,
        disabledReason: busyReason,
        onClick: () => withdrawHandedOver(asset.id, handedOver),
      });
    }
    if (
      asset.stateStatus === 'unsupported' ||
      asset.stateStatus === 'unreadable' ||
      asset.stateStatus === 'pendingUnknown' ||
      asset.stateStatus === 'stale'
    ) {
      actions.push({
        label: 'Remove',
        icon: <IconTrash size={16} />,
        color: 'red',
        variant: 'light' as const,
        disabledReason: busyReason,
        onClick: () => confirmRemoveState(asset),
      });
    }
    return actions;
  };

  const filteredAndSortedRegisteredAssets = useMemo(() => {
    const filtered = filterAssets(registeredAssets, {
      types: assetTypeFilter,
      hideZeroBalances,
    });
    // Held has no "Total supply" option: a field left from Created keeps the order.
    return sort.field === 'totalSupply'
      ? filtered
      : sortAssets(filtered, sort.field, sort.direction);
  }, [
    registeredAssets,
    hideZeroBalances,
    assetTypeFilter,
    sort.field,
    sort.direction,
  ]);

  const filteredAndSortedOwnedAssets = useMemo(
    () =>
      sortAssets(
        filterAssets(ownedAssets, { types: assetTypeFilter }),
        sort.field,
        sort.direction,
      ),
    [ownedAssets, assetTypeFilter, sort.field, sort.direction],
  );

  /** The type filter's section of the filter menu, over the types of `assets`. */
  const typeFilterSection = (assets: AssetDetails[]): FilterSection => ({
    label: 'Asset type',
    options: assetTypesOf(assets).map((type) => ({
      label: type,
      checked: assetTypeFilter.includes(type),
      onToggle: () => setAssetTypeFilter((prev) => toggleItem(prev, type)),
    })),
    emptyLabel: 'No types available',
  });
  const sortControls = (
    options: { value: AssetSortField; label: string }[],
  ): SortControlsProps<AssetSortField> | undefined =>
    viewMode === 'grid'
      ? {
          options,
          field: sort.field,
          direction: sort.direction,
          onFieldChange: sort.setField,
          onToggleDirection: sort.toggleDirection,
        }
      : undefined;

  return (
    <Container size="xl" py="xl">
      <Stack gap="lg">
        {/* Header */}
        <Group justify="space-between">
          <div>
            <Title order={2}>Confidential assets</Title>
            <Text size="sm" c="dimmed" mt={4}>
              Manage your held and created confidential assets
            </Text>
          </div>
          <Button
            leftSection={<IconPlus size={18} />}
            onClick={() => setCreateModalOpened(true)}
          >
            Create asset
          </Button>
        </Group>

        {/* Error Alert */}
        {error && (
          <Alert icon={<IconAlertCircle size={16} />} title="Error" color="red">
            {error}
          </Alert>
        )}

        {/* Tabs */}
        <Tabs value={activeTab} onChange={setActiveTab}>
          <Tabs.List>
            <Tabs.Tab value="registered" leftSection={<IconCoin size={18} />}>
              Held assets
              {registeredAssetsLoaded ? ` (${registeredAssets.length})` : ''}
            </Tabs.Tab>
            <Tabs.Tab value="owned" leftSection={<IconBriefcase size={18} />}>
              Created assets
              {ownedAssetsLoaded ? ` (${ownedAssets.length})` : ''}
            </Tabs.Tab>
            <Tabs.Tab
              value="browse"
              leftSection={<IconWorldSearch size={18} />}
              data-testid="browse-tab"
            >
              Browse network
            </Tabs.Tab>
          </Tabs.List>

          {/* Held Assets Tab */}
          <Tabs.Panel value="registered" pt="lg">
            <Card shadow="sm" padding="lg" radius="md" withBorder>
              <Card.Section withBorder inheritPadding py="xs">
                <ListHeader
                  title="Held assets"
                  count={filteredAndSortedRegisteredAssets.length}
                >
                  <ViewModeSwitch
                    values={VIEW_MODES}
                    value={viewMode}
                    onChange={setViewMode}
                    visibleFrom="md"
                  />
                  <Tooltip label="Refresh">
                    <ActionIcon
                      variant="subtle"
                      onClick={refreshRegisteredAssets}
                      disabled={!selectedKey}
                    >
                      <IconRefresh size={18} />
                    </ActionIcon>
                  </Tooltip>
                </ListHeader>
              </Card.Section>

              {recoverableIds.length >= 2 && (
                <Card.Section inheritPadding py="sm" withBorder>
                  <Alert color="yellow" icon={<IconRestore size={18} />}>
                    <Group justify="space-between" wrap="wrap" gap="xs">
                      <Text size="sm">
                        {recoverableIds.length} assets have no usable state on
                        this device.
                      </Text>
                      <Button
                        size="xs"
                        leftSection={<IconRestore size={14} />}
                        onClick={() => setRecoverIds(recoverableIds)}
                      >
                        Recover all
                      </Button>
                    </Group>
                  </Alert>
                </Card.Section>
              )}

              {/* Filters and Actions */}
              <Card.Section inheritPadding py="sm" withBorder>
                <ListToolbar
                  filter={
                    registeredAssets.length > 0
                      ? {
                          sections: [
                            {
                              label: 'Filter options',
                              options: [
                                {
                                  label: 'Hide zero balances',
                                  checked: hideZeroBalances,
                                  onToggle: () =>
                                    setHideZeroBalances(!hideZeroBalances),
                                },
                              ],
                            },
                            typeFilterSection(registeredAssets),
                          ],
                          activeCount:
                            (hideZeroBalances ? 1 : 0) + assetTypeFilter.length,
                          onClearAll: () => {
                            setHideZeroBalances(false);
                            setAssetTypeFilter([]);
                          },
                        }
                      : undefined
                  }
                  sort={
                    registeredAssets.length > 0
                      ? sortControls(HELD_SORT_OPTIONS)
                      : undefined
                  }
                >
                  <Button
                    size="xs"
                    variant="light"
                    leftSection={<IconPlus size={14} />}
                    onClick={() => setRegisterByIdModalOpened(true)}
                    disabled={!selectedKey}
                  >
                    Register for asset
                  </Button>
                </ListToolbar>
              </Card.Section>

              <Card.Section inheritPadding py="md">
                <LoadingOverlay visible={isLoadingRegisteredAssets} />

                {!selectedKey ? (
                  <Card withBorder p="xl">
                    <Stack align="center" gap="md">
                      <IconAlertCircle size={48} stroke={1.5} opacity={0.3} />
                      <div>
                        <Text ta="center" fw={500}>
                          No confidential account selected
                        </Text>
                        <Text ta="center" size="sm" c="dimmed">
                          Please select a confidential account to view held
                          assets
                        </Text>
                      </div>
                    </Stack>
                  </Card>
                ) : registeredAssets.length === 0 ? (
                  <Card withBorder p="xl">
                    <Stack align="center" gap="md">
                      <IconCoin size={48} stroke={1.5} opacity={0.3} />
                      <div>
                        <Text ta="center" fw={500}>
                          No held assets
                        </Text>
                        <Text ta="center" size="sm" c="dimmed">
                          Register with an asset to start receiving confidential
                          tokens
                        </Text>
                      </div>
                    </Stack>
                  </Card>
                ) : filteredAndSortedRegisteredAssets.length === 0 ? (
                  <Card withBorder p="xl">
                    <Stack align="center" gap="md">
                      <IconFilter size={48} stroke={1.5} opacity={0.3} />
                      <div>
                        <Text ta="center" fw={500}>
                          No assets match your filters
                        </Text>
                        <Text ta="center" size="sm" c="dimmed">
                          Try adjusting your filter settings
                        </Text>
                      </div>
                      <Button
                        size="xs"
                        variant="light"
                        onClick={() => {
                          setHideZeroBalances(false);
                          setAssetTypeFilter([]);
                        }}
                      >
                        Clear filters
                      </Button>
                    </Stack>
                  </Card>
                ) : (
                  (() => {
                    const displayAssets = filteredAndSortedRegisteredAssets.map(
                      (a) => mapAssetForDisplay(a, true),
                    );

                    if (viewMode === 'list') {
                      return (
                        <AssetTable
                          assets={displayAssets}
                          onViewDetails={(a) => {
                            handleViewDetails(a.id);
                          }}
                          showRegisteredStatus={false}
                          showActionsColumn={displayAssets.some(
                            (a) => getRegisteredAssetActions(a).length > 0,
                          )}
                          getActions={getRegisteredAssetActions}
                          blockTimeMs={blockTimeMs}
                          onSort={(field) =>
                            sort.sortBy(field as AssetSortField)
                          }
                          sortField={sort.field}
                          sortDirection={sort.direction}
                        />
                      );
                    }

                    return (
                      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
                        {displayAssets.map((asset) => {
                          return (
                            <AssetCard
                              key={asset.id}
                              asset={asset}
                              onViewDetails={() => {
                                handleViewDetails(asset.id);
                              }}
                              showRegisteredBadge={false}
                              actions={getRegisteredAssetActions(asset)}
                              blockTimeMs={blockTimeMs}
                            />
                          );
                        })}
                      </SimpleGrid>
                    );
                  })()
                )}
              </Card.Section>
            </Card>
          </Tabs.Panel>

          {/* Created Assets Tab */}
          <Tabs.Panel value="owned" pt="lg">
            <Card shadow="sm" padding="lg" radius="md" withBorder>
              <Card.Section withBorder inheritPadding py="xs">
                <ListHeader
                  title="Created assets"
                  count={filteredAndSortedOwnedAssets.length}
                >
                  <ViewModeSwitch
                    values={VIEW_MODES}
                    value={viewMode}
                    onChange={setViewMode}
                    visibleFrom="md"
                  />
                  <Tooltip label="Refresh">
                    <ActionIcon variant="subtle" onClick={refreshOwnedAssets}>
                      <IconRefresh size={18} />
                    </ActionIcon>
                  </Tooltip>
                </ListHeader>
              </Card.Section>

              {/* Filters */}
              {ownedAssets.length > 0 && (
                <Card.Section inheritPadding py="sm" withBorder>
                  <ListToolbar
                    filter={{
                      sections: [typeFilterSection(ownedAssets)],
                      activeCount: assetTypeFilter.length,
                      onClearAll: () => setAssetTypeFilter([]),
                    }}
                    sort={sortControls(CREATED_SORT_OPTIONS)}
                  />
                </Card.Section>
              )}

              <Card.Section inheritPadding py="md">
                <LoadingOverlay visible={isLoadingOwnedAssets} />

                {ownedAssets.length === 0 ? (
                  <Stack align="center" py={40}>
                    <IconBriefcase size={48} stroke={1.5} opacity={0.3} />
                    <div>
                      <Text ta="center" fw={500}>
                        No assets created yet
                      </Text>
                      <Text ta="center" size="sm" c="dimmed">
                        Create your first confidential asset to get started
                      </Text>
                    </div>
                    <Button
                      leftSection={<IconPlus size={18} />}
                      onClick={() => setCreateModalOpened(true)}
                    >
                      Create asset
                    </Button>
                  </Stack>
                ) : filteredAndSortedOwnedAssets.length === 0 ? (
                  <Card withBorder p="xl">
                    <Stack align="center" gap="md">
                      <IconFilter size={48} stroke={1.5} opacity={0.3} />
                      <div>
                        <Text ta="center" fw={500}>
                          No assets match your filters
                        </Text>
                        <Text ta="center" size="sm" c="dimmed">
                          Try adjusting your filter settings
                        </Text>
                      </div>
                      <Button
                        size="xs"
                        variant="light"
                        onClick={() => {
                          setAssetTypeFilter([]);
                        }}
                      >
                        Clear filters
                      </Button>
                    </Stack>
                  </Card>
                ) : (
                  (() => {
                    // Check which owned assets are also registered
                    const registeredAssetIds = new Set(
                      registeredAssets.map((a) => a.assetId),
                    );
                    const retryableIds = new Set(
                      registeredAssets
                        .filter((a) => a.canRegisterAgain)
                        .map((a) => a.assetId),
                    );

                    const displayAssets = filteredAndSortedOwnedAssets.map(
                      (a) =>
                        mapAssetForDisplay(
                          a,
                          registeredAssetIds.has(a.assetId),
                        ),
                    );

                    // Mint spends the account state: only from a state that loaded and has
                    // no unresolved transaction.
                    const stateStatusById = new Map(
                      registeredAssets.map((a) => [a.assetId, a.stateStatus]),
                    );
                    const mintBlockedReason = (asset: DisplayAsset) => {
                      if (isStateLocked(selectedKey?.publicKey, asset.id)) {
                        return STATE_IN_USE_MESSAGE;
                      }
                      const status = stateStatusById.get(asset.id);
                      return status === 'ok'
                        ? undefined
                        : (accountStateMessage(status) ??
                            "This key's saved state for this asset hasn't loaded. Refresh the Held assets tab.");
                    };

                    // The table's actions; the cards show them as light buttons with
                    // smaller icons.
                    const getAssetActions = (
                      asset: DisplayAsset,
                      card = false,
                    ) => {
                      const iconSize = card ? 14 : 16;
                      const look = card ? { variant: 'light' as const } : {};
                      const actions = [];

                      // Register if not registered, or again if this device has no
                      // usable state for it (an interrupted registration).
                      if (!asset.isRegistered || retryableIds.has(asset.id)) {
                        actions.push({
                          label: asset.isRegistered
                            ? 'Register again'
                            : 'Register',
                          icon: <IconPlus size={iconSize} />,
                          onClick: () => {
                            setSelectedAssetForRegistration({
                              assetId: asset.id,
                              assetName: asset.name,
                            });
                            setRegisterModalOpened(true);
                          },
                          ...look,
                        });
                      }

                      // Only show Mint if registered
                      if (asset.isRegistered) {
                        actions.push({
                          label: 'Mint',
                          icon: <IconCoins size={iconSize} />,
                          disabledReason: mintBlockedReason(asset),
                          onClick: () => {
                            setSelectedAssetForMinting({
                              assetId: asset.id,
                              assetName: asset.name,
                              decimals: asset.decimals,
                            });
                            setMintModalOpened(true);
                          },
                          ...look,
                        });
                      }

                      return actions;
                    };

                    if (viewMode === 'list') {
                      return (
                        <AssetTable
                          assets={displayAssets}
                          onViewDetails={(a) => {
                            handleViewDetails(a.id);
                          }}
                          showRegisteredStatus={false}
                          getActions={getAssetActions}
                          showTotalSupply={true}
                          onSort={(field) =>
                            sort.sortBy(field as AssetSortField)
                          }
                          sortField={sort.field}
                          sortDirection={sort.direction}
                        />
                      );
                    }

                    return (
                      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
                        {displayAssets.map((asset) => {
                          return (
                            <AssetCard
                              key={asset.id}
                              asset={asset}
                              onViewDetails={() => {
                                handleViewDetails(asset.id);
                              }}
                              actions={getAssetActions(asset, true)}
                            />
                          );
                        })}
                      </SimpleGrid>
                    );
                  })()
                )}
              </Card.Section>
            </Card>
          </Tabs.Panel>

          {/* Browse the network's assets (indexer) */}
          <Tabs.Panel value="browse" pt="lg">
            {activeTab === 'browse' && (
              <AssetBrowser
                registeredAssetIds={registeredAssetIdSet}
                onRegister={(asset) => {
                  setSelectedAssetForRegistration(asset);
                  setRegisterModalOpened(true);
                }}
              />
            )}
          </Tabs.Panel>
        </Tabs>
      </Stack>

      {/* Details Drawer */}
      <AssetDetailsDrawer
        opened={detailsDrawerOpened}
        onClose={() => setDetailsDrawerOpened(false)}
        assetId={selectedAssetId}
      />

      {/* Create Asset Modal */}
      <CreateAssetModal
        opened={createModalOpened}
        onClose={() => setCreateModalOpened(false)}
      />

      {/* Register Asset Modal */}
      <RegisterAssetModal
        opened={registerModalOpened && !!selectedAssetForRegistration}
        onClose={() => {
          setRegisterModalOpened(false);
          setSelectedAssetForRegistration(null);
        }}
        assetId={selectedAssetForRegistration?.assetId || ''}
        assetName={selectedAssetForRegistration?.assetName}
      />
      {/* Recovery dialog */}
      <RecoveryModal
        opened={recoverIds !== null}
        onClose={() => setRecoverIds(null)}
        mode="recover"
        assetIds={recoverIds ?? []}
      />
      {/* Register by Asset ID Modal */}
      <RegisterByAssetIdModal
        opened={registerByIdModalOpened}
        onClose={() => setRegisterByIdModalOpened(false)}
      />
      {/* Mint Asset Modal */}
      <MintAssetModal
        opened={mintModalOpened && !!selectedAssetForMinting}
        onClose={() => {
          setMintModalOpened(false);
          setSelectedAssetForMinting(null);
        }}
        assetId={selectedAssetForMinting?.assetId || ''}
        assetName={selectedAssetForMinting?.assetName}
        decimals={selectedAssetForMinting?.decimals}
      />
    </Container>
  );
}
