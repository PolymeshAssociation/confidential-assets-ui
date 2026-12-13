/**
 * Settlement Page
 *
 * Page for creating and managing settlement instructions
 */

import {
  ListHeader,
  ListToolbar,
  ViewModeSwitch,
} from '@/components/ListToolbar';
import { PublicKeyExporter } from '@/components/key/PublicKeyExporter';
import {
  MultiLegSettlementModal,
  ReceiveSettlementModal,
  SendSettlementModal,
  SettlementDetailsModal,
} from '@/components/settlement';
import { TransferCard } from '@/components/settlement/TransferCard';
import { TransferScanBar } from '@/components/settlement/TransferScanBar';
import { TransferTable } from '@/components/settlement/TransferTable';
import { BundleFileView } from '@/components/settlement/draft/BundleFileView';
import { DraftsPanel } from '@/components/settlement/draft/DraftsPanel';
import { SettlementDraftModal } from '@/components/settlement/draft/SettlementDraftModal';
import {
  DRAFT_CARD,
  DRAFT_CARD_TITLE,
} from '@/components/settlement/draftCopy';
import {
  NO_TRANSFER_FILTERS,
  buildTransferRows,
  needsActionBySettlement,
  transferFilterCount,
  type TransferFilters,
  type TransferSortField,
} from '@/components/settlement/transferListView';
import { VIEW_TRANSFER_SCAN_HINT } from '@/components/settlement/transferScanView';
import { useAsset } from '@/hooks/useAsset';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useIndexer } from '@/hooks/useIndexer';
import { useListSort } from '@/hooks/useListSort';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useSettlement } from '@/hooks/useSettlement';
import { useTransferScan } from '@/hooks/useTransferScan';
import type { SettlementBundleV1 } from '@/services/confidential/settlement';
import type { SettlementDraftRecord } from '@/services/storage/draftStorage';
import type {
  SettlementChainData,
  SettlementRecord,
  SettlementRole,
  SettlementStatus,
} from '@/types/settlement';
import { isHex32 } from '@/utils/hex';
import { toggleItem } from '@/utils/listItems';
import {
  Alert,
  Button,
  Card,
  Chip,
  Container,
  Group,
  SimpleGrid,
  Stack,
  Tabs,
  Text,
  TextInput,
  ThemeIcon,
  Title,
  Tooltip,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconArrowsExchange,
  IconDownload,
  IconFileText,
  IconFilter,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconUpload,
} from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const ROLE_FILTERS: { value: SettlementRole; label: string }[] = [
  { value: 'sender', label: 'Sender' },
  { value: 'receiver', label: 'Receiver' },
  { value: 'mediator', label: 'Mediator' },
  { value: 'auditor', label: 'Auditor' },
];
const STATUS_FILTERS: SettlementStatus[] = [
  'Pending',
  'Executed',
  'Finalized',
  'Rejected',
];
const SORT_OPTIONS: { value: TransferSortField; label: string }[] = [
  { value: 'status', label: 'Status' },
  { value: 'roles', label: 'Roles' },
  { value: 'legs', label: 'Legs' },
  { value: 'date', label: 'Date' },
];

export function SettlementPage() {
  const { settlements, refreshSettlements, querySettlementDetails } =
    useSettlement();
  const { selectedKey } = useConfidentialKey();
  const { registeredAssets } = useAsset();
  const { polkadotApi, selectedAccount } = usePolymesh();

  const [activeTab, setActiveTab] = useState<string | null>('create');
  const [searchSettlementId, setSearchSettlementId] = useState('');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isReceiveModalOpen, setIsReceiveModalOpen] = useState(false);
  const [isMultiLegModalOpen, setIsMultiLegModalOpen] = useState(false);
  const [multiLegMode, setMultiLegMode] = useState<'transfer' | 'draft'>(
    'transfer',
  );
  // The draft dialog: a draft opened or just created; a bundle for its submitter.
  const [draftView, setDraftView] = useState<{
    record: SettlementDraftRecord;
    justCreated?: { saved: boolean };
  } | null>(null);
  const [bundleView, setBundleView] = useState<SettlementBundleV1 | null>(null);
  const [draftsVersion, setDraftsVersion] = useState(0);
  const [viewSettlementId, setViewSettlementId] = useState<string>('');
  const [viewLegId, setViewLegId] = useState<number>(0);
  const [isDetailsModalOpen, setIsDetailsModalOpen] = useState(false);
  const [settlementChainData, setSettlementChainData] = useState<
    Map<string, SettlementChainData>
  >(new Map());
  const [loadingChainData, setLoadingChainData] = useState<Set<string>>(
    new Set(),
  );
  const [failedChainData, setFailedChainData] = useState<Set<string>>(
    new Set(),
  );
  // Ref used as an in-flight guard inside useCallback to avoid recreating the
  // callback (and re-triggering the load effect) on every loading state change.
  const inFlightRef = useRef<Set<string>>(new Set());

  // View and filter state
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [filters, setFilters] = useState<TransferFilters>(NO_TRANSFER_FILTERS);
  const transferScan = useTransferScan();
  const { found: scanFound } = transferScan;
  const { status: indexerStatus } = useIndexer();
  const sort = useListSort<TransferSortField>('date', 'desc');

  // Convert settlements map to array
  const settlementsList = Array.from(
    settlements.values(),
  ) as SettlementRecord[];

  // The action each record asks of this account, for the legs the transfer scan found.
  const needsAction = useMemo(
    () => needsActionBySettlement(scanFound, settlementChainData),
    [scanFound, settlementChainData],
  );

  const rows = useMemo(
    () =>
      buildTransferRows(
        {
          settlements: settlementsList,
          chainData: settlementChainData,
          loading: loadingChainData,
          needsAction,
        },
        filters,
        { field: sort.field, direction: sort.direction },
      ),
    [
      settlementsList,
      settlementChainData,
      loadingChainData,
      needsAction,
      filters,
      sort.field,
      sort.direction,
    ],
  );
  const filterCount = transferFilterCount(filters);
  // The filter menu's "Clear all": its roles and statuses ("Needs my action" is its own switch).
  const clearFilters = () =>
    setFilters((prev) => ({ ...prev, roles: [], statuses: [] }));
  // The empty list's "Clear filters": everything that can hide a transfer, the switch too.
  const clearAllFilters = () => setFilters(NO_TRANSFER_FILTERS);

  // Load settlement chain data (status, legs, affirmations)
  const loadSettlementChainData = useCallback(
    async (settlementId: string) => {
      if (!polkadotApi || inFlightRef.current.has(settlementId)) return;

      inFlightRef.current.add(settlementId);
      setLoadingChainData((prev) => new Set(prev).add(settlementId));

      try {
        const details = await querySettlementDetails(settlementId);

        setSettlementChainData((prev) => {
          const newMap = new Map(prev);
          newMap.set(settlementId, {
            status: details.status,
            pendingAffirmations: details.pendingAffirmations,
            pendingFinalizations: details.pendingFinalizations,
            legCount: details.legIds.length,
            legAffirmations: details.legAffirmations,
            memo: details.memo,
          });
          return newMap;
        });
      } catch (err) {
        console.error(
          'Failed to load settlement chain data:',
          settlementId,
          err,
        );
        setFailedChainData((prev) => new Set(prev).add(settlementId));
      } finally {
        inFlightRef.current.delete(settlementId);
        setLoadingChainData((prev) => {
          const newSet = new Set(prev);
          newSet.delete(settlementId);
          return newSet;
        });
      }
    },
    [polkadotApi, querySettlementDetails],
  );

  // Refresh all chain data for existing settlements
  const refreshAllChainData = useCallback(() => {
    if (polkadotApi && settlementsList.length > 0) {
      settlementsList.forEach((settlement) => {
        loadSettlementChainData(settlement.settlementId);
      });
    }
  }, [polkadotApi, settlementsList, loadSettlementChainData]);

  // Load chain data for all settlements when they change
  useEffect(() => {
    if (polkadotApi && settlementsList.length > 0) {
      settlementsList.forEach((settlement) => {
        if (
          !settlementChainData.has(settlement.settlementId) &&
          !failedChainData.has(settlement.settlementId)
        ) {
          loadSettlementChainData(settlement.settlementId);
        }
      });
    }
  }, [
    settlementsList,
    polkadotApi,
    settlementChainData,
    failedChainData,
    loadSettlementChainData,
  ]);

  // Handle viewing a settlement from the list
  const handleViewSettlement = (settlement: SettlementRecord) => {
    setViewSettlementId(settlement.settlementId);
    setViewLegId(0);
    setIsDetailsModalOpen(true);
  };

  // Handle viewing a settlement from search
  const handleViewFromSearch = () => {
    if (!searchSettlementId) return;
    setViewSettlementId(searchSettlementId);
    setViewLegId(0);
    setIsDetailsModalOpen(true);
  };

  return (
    <Container size="xl" py="xl">
      <Stack gap="lg">
        {/* Header */}
        <Group justify="space-between">
          <div>
            <Title order={2}>Transfer instructions</Title>
            <Text size="sm" c="dimmed" mt={4}>
              Create and manage confidential asset transfers
            </Text>
          </div>
          <Button
            leftSection={<IconRefresh size={16} />}
            variant="light"
            onClick={() => {
              refreshSettlements();
              refreshAllChainData();
            }}
          >
            Refresh
          </Button>
        </Group>

        {/* Alert if no key is selected */}
        {!selectedKey && (
          <Alert
            icon={<IconAlertCircle size={16} />}
            title="No confidential account selected"
            color="yellow"
          >
            Please select a confidential account to create or view transfers.
          </Alert>
        )}

        {/* Tabs */}
        <Tabs value={activeTab} onChange={setActiveTab}>
          <Tabs.List>
            <Tabs.Tab value="create" leftSection={<IconPlus size={16} />}>
              Create transfer
            </Tabs.Tab>
            <Tabs.Tab value="view" leftSection={<IconSearch size={16} />}>
              View transfer
            </Tabs.Tab>
            <Tabs.Tab
              value="list"
              leftSection={<IconArrowsExchange size={16} />}
            >
              My transfers{needsAction.size > 0 ? ` (${needsAction.size})` : ''}
            </Tabs.Tab>
            <Tabs.Tab value="drafts" leftSection={<IconFileText size={16} />}>
              Drafts
            </Tabs.Tab>
          </Tabs.List>

          {/* Drafts Tab: proofs from other parties */}
          <Tabs.Panel value="drafts" pt="lg">
            <DraftsPanel
              version={draftsVersion}
              onOpenDraft={(record) => setDraftView({ record })}
              onOpenBundle={setBundleView}
            />
          </Tabs.Panel>

          {/* My Settlements Tab */}
          <Tabs.Panel value="list" pt="lg">
            <Stack gap="md" mb="md">
              <TransferScanBar
                scan={() => void transferScan.scan()}
                cancel={transferScan.cancel}
                running={transferScan.running}
                progress={transferScan.progress}
                lastScan={transferScan.lastScan}
                error={transferScan.error}
                hasKey={!!selectedKey}
                knownCount={transferScan.found.length}
              />
            </Stack>
            <Card shadow="sm" padding="lg" radius="md" withBorder>
              <Card.Section withBorder inheritPadding py="xs">
                <ListHeader
                  title="My transfers"
                  count={
                    <>
                      {rows.length}
                      {filterCount > 0 ? ` / ${settlementsList.length}` : ''}
                    </>
                  }
                >
                  {transferScan.found.length > 0 && (
                    <Chip
                      checked={filters.needsActionOnly}
                      onChange={(needsActionOnly) =>
                        setFilters((prev) => ({ ...prev, needsActionOnly }))
                      }
                      size="sm"
                      data-testid="needs-action-filter"
                    >
                      Needs my action
                    </Chip>
                  )}
                  <ViewModeSwitch
                    values={['cards', 'table']}
                    value={viewMode}
                    onChange={setViewMode}
                    visibleFrom="md"
                  />
                </ListHeader>
              </Card.Section>

              {settlementsList.length > 0 && (
                <Card.Section inheritPadding py="sm" withBorder>
                  <ListToolbar
                    filter={{
                      sections: [
                        {
                          label: 'Filter by role',
                          options: ROLE_FILTERS.map(({ value, label }) => ({
                            label,
                            checked: filters.roles.includes(value),
                            onToggle: () =>
                              setFilters((prev) => ({
                                ...prev,
                                roles: toggleItem(prev.roles, value),
                              })),
                          })),
                        },
                        {
                          label: 'Filter by status',
                          options: STATUS_FILTERS.map((value) => ({
                            label: value,
                            checked: filters.statuses.includes(value),
                            onToggle: () =>
                              setFilters((prev) => ({
                                ...prev,
                                statuses: toggleItem(prev.statuses, value),
                              })),
                          })),
                        },
                      ],
                      activeCount: filterCount,
                      onClearAll: clearFilters,
                    }}
                    sort={
                      viewMode === 'cards'
                        ? {
                            options: SORT_OPTIONS,
                            field: sort.field,
                            direction: sort.direction,
                            onFieldChange: sort.setField,
                            onToggleDirection: sort.toggleDirection,
                          }
                        : undefined
                    }
                  />
                </Card.Section>
              )}

              <Card.Section inheritPadding py="md">
                {settlementsList.length === 0 ? (
                  <Stack align="center" py={40}>
                    <IconArrowsExchange size={48} stroke={1.5} opacity={0.3} />
                    <Text c="dimmed" size="sm">
                      No transfers yet
                    </Text>
                    <Text c="dimmed" size="xs">
                      Create your first transfer to send confidential assets
                    </Text>
                  </Stack>
                ) : rows.length === 0 ? (
                  <Stack align="center" py={40}>
                    <IconFilter size={48} stroke={1.5} opacity={0.3} />
                    <Text c="dimmed" size="sm">
                      No transfers match your filters
                    </Text>
                    <Button
                      variant="subtle"
                      size="sm"
                      onClick={clearAllFilters}
                    >
                      Clear filters
                    </Button>
                  </Stack>
                ) : viewMode === 'table' ? (
                  <TransferTable
                    rows={rows}
                    sortField={sort.field}
                    sortDirection={sort.direction}
                    onSort={sort.sortBy}
                    onOpen={handleViewSettlement}
                    onRemoved={refreshSettlements}
                  />
                ) : (
                  <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
                    {rows.map((row) => (
                      <TransferCard
                        key={row.settlement.settlementId}
                        row={row}
                        onOpen={handleViewSettlement}
                        onRemoved={refreshSettlements}
                      />
                    ))}
                  </SimpleGrid>
                )}
              </Card.Section>
            </Card>
          </Tabs.Panel>

          {/* Create Transfer Tab */}
          <Tabs.Panel value="create" pt="lg">
            <Stack gap="md">
              <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="md">
                <Card withBorder padding="lg" radius="md">
                  <Stack align="center" gap="md">
                    <ThemeIcon
                      size={48}
                      radius="md"
                      variant="light"
                      color="polyPink"
                    >
                      <IconUpload size={24} />
                    </ThemeIcon>
                    <Stack gap={4} align="center">
                      <Text fw={500}>Send assets</Text>
                      <Text size="xs" c="dimmed" ta="center">
                        Send confidential assets to another party
                      </Text>
                    </Stack>
                    <Tooltip
                      label="Register for at least one asset to send"
                      disabled={registeredAssets.length > 0}
                    >
                      <Button
                        fullWidth
                        onClick={() => setIsCreateModalOpen(true)}
                        disabled={registeredAssets.length === 0}
                      >
                        Create transfer
                      </Button>
                    </Tooltip>
                  </Stack>
                </Card>

                <Card withBorder padding="lg" radius="md">
                  <Stack align="center" gap="md">
                    <ThemeIcon
                      size={48}
                      radius="md"
                      variant="light"
                      color="teal"
                    >
                      <IconDownload size={24} />
                    </ThemeIcon>
                    <Stack gap={4} align="center">
                      <Text fw={500}>Receive assets</Text>
                      <Text size="xs" c="dimmed" ta="center">
                        Initiate a request to receive assets
                      </Text>
                    </Stack>
                    <Tooltip
                      label="Register for at least one asset to receive"
                      disabled={registeredAssets.length > 0}
                    >
                      <Button
                        fullWidth
                        variant="light"
                        onClick={() => setIsReceiveModalOpen(true)}
                        disabled={registeredAssets.length === 0}
                      >
                        Request transfer
                      </Button>
                    </Tooltip>
                  </Stack>
                </Card>

                <Card withBorder padding="lg" radius="md">
                  <Stack align="center" gap="md">
                    <ThemeIcon
                      size={48}
                      radius="md"
                      variant="light"
                      color="violet"
                    >
                      <IconArrowsExchange size={24} />
                    </ThemeIcon>
                    <Stack gap={4} align="center">
                      <Text fw={500}>Multi-leg transfer</Text>
                      <Text size="xs" c="dimmed" ta="center">
                        Complex swaps involving multiple parties
                      </Text>
                    </Stack>
                    <Button
                      fullWidth
                      variant="outline"
                      onClick={() => {
                        setMultiLegMode('transfer');
                        setIsMultiLegModalOpen(true);
                      }}
                      disabled={!selectedAccount}
                    >
                      Multi-leg builder
                    </Button>
                  </Stack>
                </Card>

                <Card withBorder padding="lg" radius="md">
                  <Stack align="center" gap="md">
                    <ThemeIcon
                      size={48}
                      radius="md"
                      variant="light"
                      color="indigo"
                    >
                      <IconFileText size={24} />
                    </ThemeIcon>
                    <Stack gap={4} align="center">
                      <Text fw={500} ta="center">
                        {DRAFT_CARD_TITLE}
                      </Text>
                      <Text size="xs" c="dimmed" ta="center">
                        {DRAFT_CARD}
                      </Text>
                    </Stack>
                    <Button
                      fullWidth
                      variant="outline"
                      data-testid="open-draft-builder"
                      onClick={() => {
                        setMultiLegMode('draft');
                        setIsMultiLegModalOpen(true);
                      }}
                    >
                      Create a draft
                    </Button>
                  </Stack>
                </Card>
              </SimpleGrid>

              {selectedKey && registeredAssets.length === 0 && (
                <Alert
                  icon={<IconAlertCircle size={16} />}
                  title="Asset registration required"
                  color="yellow"
                >
                  You must register for assets on the Asset Management page
                  before you can send or receive them.
                </Alert>
              )}

              {/* Public Key Exporter */}
              {selectedKey && <PublicKeyExporter />}
            </Stack>
          </Tabs.Panel>

          {/* View Settlement Tab */}
          <Tabs.Panel value="view" pt="lg">
            <Card shadow="sm" padding="lg" radius="md" withBorder>
              <Card.Section withBorder inheritPadding py="xs">
                <Text fw={500}>View transfer by ID</Text>
              </Card.Section>

              <Card.Section inheritPadding py="md">
                <Stack gap="md">
                  <TextInput
                    label="Transfer ID"
                    placeholder="Enter transfer ID (0x...)"
                    value={searchSettlementId}
                    onChange={(e) => setSearchSettlementId(e.target.value)}
                    leftSection={<IconSearch size={16} />}
                    error={
                      searchSettlementId && !isHex32(searchSettlementId)
                        ? 'Transfer ID must be a 32-byte hex string (0x followed by 64 hex characters)'
                        : null
                    }
                  />

                  <Button
                    disabled={
                      !selectedKey ||
                      !searchSettlementId ||
                      !isHex32(searchSettlementId)
                    }
                    leftSection={<IconSearch size={16} />}
                    onClick={handleViewFromSearch}
                  >
                    Decrypt & view
                  </Button>

                  {indexerStatus.state === 'ready' && (
                    <Text size="xs" c="dimmed" data-testid="view-scan-hint">
                      {VIEW_TRANSFER_SCAN_HINT}
                    </Text>
                  )}
                  <Text size="xs" c="dimmed" mt="md">
                    Enter a transfer ID to decrypt and view its details. You
                    must be involved in the transfer (sender, receiver,
                    mediator, or auditor) to decrypt it.
                  </Text>
                </Stack>
              </Card.Section>
            </Card>
          </Tabs.Panel>
        </Tabs>
      </Stack>

      {/* Create Settlement Modal */}
      <SendSettlementModal
        opened={isCreateModalOpen}
        onClose={() => {
          setIsCreateModalOpen(false);
          refreshSettlements();
        }}
      />

      {/* Receive Settlement Modal */}
      <ReceiveSettlementModal
        opened={isReceiveModalOpen}
        onClose={() => {
          setIsReceiveModalOpen(false);
          refreshSettlements();
        }}
      />

      {/* Multi-Leg Transfer Modal */}
      <MultiLegSettlementModal
        opened={isMultiLegModalOpen}
        mode={multiLegMode}
        onClose={() => {
          setIsMultiLegModalOpen(false);
          refreshSettlements();
        }}
        onDraftCreated={(out) => {
          setDraftView({
            record: out.record,
            justCreated: { saved: out.saved },
          });
          setDraftsVersion((v) => v + 1);
        }}
      />

      {/* A settlement draft, and a bundle for its submitter */}
      <SettlementDraftModal
        opened={draftView !== null}
        record={draftView?.record ?? null}
        justCreated={draftView?.justCreated}
        onClose={() => {
          setDraftView(null);
          setDraftsVersion((v) => v + 1);
          refreshSettlements();
        }}
      />
      <BundleFileView
        opened={bundleView !== null}
        bundle={bundleView}
        onClose={() => {
          setBundleView(null);
          setDraftsVersion((v) => v + 1);
          refreshSettlements();
        }}
      />

      {/* Settlement Details Modal */}
      {viewSettlementId && (
        <SettlementDetailsModal
          opened={isDetailsModalOpen}
          onClose={() => {
            setIsDetailsModalOpen(false);
            setViewSettlementId('');
            refreshSettlements();
            loadSettlementChainData(viewSettlementId);
          }}
          settlementId={viewSettlementId}
          initialLegId={viewLegId}
          onAffirmationComplete={() => {
            loadSettlementChainData(viewSettlementId);
          }}
        />
      )}
    </Container>
  );
}
