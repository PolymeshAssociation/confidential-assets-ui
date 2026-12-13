/**
 * The observer view: what anyone can read without a key. Needs the chain connection only; no
 * wallet, no confidential key. Offers no action.
 */

import type { ViewMode } from '@/components/observer';
import {
  OBSERVER_COPY,
  ObserverAssets,
  ObserverNetworkStats,
  ObserverSettlementList,
  ObserverSettlementView,
  ViewingAsBar,
} from '@/components/observer';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useIndexer } from '@/hooks/useIndexer';
import { useLegDecryption } from '@/hooks/useLegDecryption';
import { useModal } from '@/hooks/useModal';
import { useObserverSettlement } from '@/hooks/useObserverSettlement';
import {
  OBSERVER_PAGE_SIZE,
  useObserverSettlements,
} from '@/hooks/useObserverSettlements';
import { useTreeSizes } from '@/hooks/useTreeSizes';
import type { IndexedSettlementStatus } from '@/services/indexer';
import { Alert, Container, Stack, Text, Title } from '@mantine/core';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

export function ObserverPage() {
  const [params, setParams] = useSearchParams();
  const settlementId = params.get('settlement');
  const { selectedKey } = useConfidentialKey();
  const { openConfidentialAccountModal } = useModal();
  const navigate = useNavigate();
  // Opens on "Observer"; `view=key` takes effect only with a key selected.
  const mode: ViewMode =
    params.get('view') === 'key' && selectedKey ? 'key' : 'public';
  const { client, status, refresh } = useIndexer();
  const [filter, setFilter] = useState<IndexedSettlementStatus | null>(null);
  const [page, setPage] = useState(1);
  const { sizes, error: sizesError } = useTreeSizes();
  const list = useObserverSettlements({ status: filter, page });
  const open = useObserverSettlement(settlementId);
  const finalizedBlock =
    status.state === 'ready' ? status.finalizedNumber : null;

  const keyed = useLegDecryption({
    mode,
    settlement: open.settlement,
    rows: list.rows,
  });

  const openSettlement = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('settlement', id);
    setParams(next);
  };
  const setMode = (m: ViewMode) => {
    const next = new URLSearchParams(params);
    next.set('view', m);
    setParams(next);
  };

  return (
    <Container size="xl" py="md">
      <Stack gap="lg" data-testid="observer-page">
        <Stack gap="xs">
          <Title order={2}>Observer view</Title>
          <ViewingAsBar
            mode={mode}
            onMode={setMode}
            alias={selectedKey?.alias ?? null}
            onPickKey={openConfidentialAccountModal}
            busy={keyed.busy}
          />
          <Text size="sm" c="dimmed">
            {OBSERVER_COPY.publicPerTransfer}
          </Text>
          <Text size="sm" c="dimmed">
            {OBSERVER_COPY.signer}
          </Text>
        </Stack>

        <ObserverNetworkStats
          sizes={sizes}
          error={sizesError}
          counts={client ? list.counts : null}
        />

        {settlementId && (
          <ObserverSettlementView
            settlement={open.settlement}
            loading={open.loading}
            error={open.error}
            mode={mode}
            readings={keyed.readings}
            alias={selectedKey?.alias ?? null}
            onOpenInTransfers={() => navigate('/settlements')}
          />
        )}
        {keyed.error && (
          <Alert color="red" title="The key could not read">
            <Text size="sm">{keyed.error}</Text>
          </Alert>
        )}

        <ObserverSettlementList
          indexerReady={client !== null}
          status={status}
          rows={list.rows}
          totalCount={list.totalCount}
          pageSize={OBSERVER_PAGE_SIZE}
          page={page}
          onPage={setPage}
          filter={filter}
          onFilter={(s) => {
            setFilter(s);
            setPage(1);
          }}
          loading={list.loading}
          error={list.error}
          onRetry={() => {
            void refresh();
            list.reload();
          }}
          onOpen={openSettlement}
          selectedId={settlementId}
          finalizedBlock={finalizedBlock}
          roles={mode === 'key' ? keyed.roles : undefined}
          rolesNote={mode === 'key' ? OBSERVER_COPY.rolesNote : null}
        />

        <ObserverAssets />
      </Stack>
    </Container>
  );
}
