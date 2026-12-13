import type { TreeSizes } from '@/services/confidential/observer';
import type { IndexedSettlementStatus } from '@/services/indexer';
import { SETTLEMENT_STATUSES } from '@/services/indexer';
import { formatCount } from '@/utils/formatText';
import { Card, Group, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { OBSERVER_COPY } from './observerCopy';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Stack gap={0}>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="sm" fw={600}>
        {value}
      </Text>
    </Stack>
  );
}

const n = (v: number | string) =>
  typeof v === 'number' ? formatCount(v) : formatCount(BigInt(v));

/** The trees' public sizes (`useTreeSizes`), and transfer counts when the indexer is ready. */
export function ObserverNetworkStats({
  sizes,
  error,
  counts,
}: {
  sizes: TreeSizes | null;
  error: string | null;
  counts: Record<IndexedSettlementStatus, number> | null;
}) {
  return (
    <SimpleGrid
      cols={{ base: 1, md: counts ? 3 : 2 }}
      data-testid="observer-trees"
    >
      <Card withBorder padding="md" radius="md">
        <Stack gap="xs">
          <Title order={6}>Account tree</Title>
          {sizes ? (
            <Group gap="lg">
              <Stat label="Leaves" value={n(sizes.account.leaves)} />
              <Stat
                label="Last committed leaf"
                value={n(sizes.account.lastCommittedLeaf)}
              />
              <Stat label="Height" value={n(sizes.account.height)} />
              <Stat
                label="Last update"
                value={`#${n(sizes.account.lastUpdateBlock)}`}
              />
            </Group>
          ) : (
            <Text size="sm" c={error ? 'red' : 'dimmed'}>
              {error ?? 'Reading…'}
            </Text>
          )}
          <Text size="xs" c="dimmed">
            {OBSERVER_COPY.accountTree}
          </Text>
        </Stack>
      </Card>
      <Card withBorder padding="md" radius="md">
        <Stack gap="xs">
          <Title order={6}>Asset tree</Title>
          {sizes ? (
            <Group gap="lg">
              <Stat label="Assets" value={n(sizes.asset.assets)} />
              <Stat label="Height" value={n(sizes.asset.height)} />
              <Stat
                label="Last update"
                value={`#${n(sizes.asset.lastUpdateBlock)}`}
              />
            </Group>
          ) : (
            <Text size="sm" c="dimmed">
              {error ? '' : 'Reading…'}
            </Text>
          )}
          {sizes && (
            <Text size="xs" c="dimmed">
              At finalized block #{n(sizes.atBlock)}.
            </Text>
          )}
        </Stack>
      </Card>
      {counts && (
        <Card withBorder padding="md" radius="md">
          <Stack gap="xs">
            <Title order={6}>Transfers (indexer)</Title>
            <Group gap="lg">
              {SETTLEMENT_STATUSES.map((s) => (
                <Stat key={s} label={s} value={n(counts[s])} />
              ))}
            </Group>
          </Stack>
        </Card>
      )}
    </SimpleGrid>
  );
}
