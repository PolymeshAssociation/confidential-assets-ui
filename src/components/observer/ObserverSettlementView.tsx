import { FromIndexerBadge, SettlementStatusBadge } from '@/components/status';
import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import { Alert, Card, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { OBSERVER_COPY } from './observerCopy';
import { ObserverLegRow } from './ObserverLegRow';
import type { LegReading, ObserverSettlement, ViewMode } from './observerView';
import { statusLabel } from './observerView';

/** One transfer: status, memo and legs, read without a key (`useObserverSettlement`). */
export function ObserverSettlementView({
  settlement,
  loading,
  error,
  mode,
  readings,
  alias,
  onOpenInTransfers,
}: {
  settlement: ObserverSettlement | null;
  loading: boolean;
  error: string | null;
  mode: ViewMode;
  readings: ReadonlyMap<number, LegReading>;
  alias: string | null;
  onOpenInTransfers?: (settlementId: string) => void;
}) {
  if (error) {
    return (
      <Alert color="red" title="Could not read this transfer">
        <Text size="sm">{error}</Text>
      </Alert>
    );
  }
  if (!settlement) {
    return loading ? <Loader size="sm" /> : null;
  }
  return (
    <Card withBorder padding="md" radius="md" data-testid="observer-settlement">
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap">
          <Group gap="xs" wrap="wrap">
            <Title order={5}>Transfer</Title>
            <TruncatedWithCopy value={settlement.settlementId} size="sm" />
          </Group>
          <Group gap="xs">
            {settlement.source === 'indexer' && <FromIndexerBadge />}
            <SettlementStatusBadge
              status={settlement.status}
              label={statusLabel(settlement)}
              testId="observer-status"
            />
            {loading && <Loader size="xs" />}
          </Group>
        </Group>
        <Group gap="xs">
          <Text size="sm" c="dimmed">
            Memo (public):
          </Text>
          <Text size="sm">
            {settlement.memo ? `"${settlement.memo}"` : 'none'}
          </Text>
        </Group>
        {settlement.source !== 'chain' && (
          <Alert color="gray" py="xs">
            <Text size="xs">{OBSERVER_COPY.finished}</Text>
          </Alert>
        )}
        {settlement.source === 'pruned' && (
          <Text size="sm" c="dimmed">
            No indexer is available to serve this transfer&apos;s legs.
          </Text>
        )}
        {settlement.legs.map((leg) => (
          <ObserverLegRow
            key={leg.legId}
            settlementId={settlement.settlementId}
            leg={leg}
            mode={mode}
            reading={readings.get(leg.legId)}
            alias={alias}
            onOpenInTransfers={
              onOpenInTransfers && settlement.source === 'chain'
                ? () => onOpenInTransfers(settlement.settlementId)
                : undefined
            }
          />
        ))}
      </Stack>
    </Card>
  );
}
