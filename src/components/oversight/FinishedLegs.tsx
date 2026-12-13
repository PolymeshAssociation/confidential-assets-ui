import { FromIndexerBadge, RoleBadge } from '@/components/status';
import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import { useAsset } from '@/hooks/useAsset';
import { useFinishedOversightLegs } from '@/hooks/useFinishedOversightLegs';
import { useIndexer } from '@/hooks/useIndexer';
import { legKey } from '@/services/confidential/settlement/legKey';
import { formatDate } from '@/utils/formatDate';
import { formatCount } from '@/utils/formatText';
import { formatAmount } from '@/utils/tokenAmount';
import { Button, Card, Group, Stack, Text, Title } from '@mantine/core';
import { IconDatabase } from '@tabler/icons-react';
import { OVERSIGHT_COPY, roleLabel, scanResult } from './oversightCopy';

/**
 * Finished transfers the key reads, from the indexer's copy (opt-in, indexer only, at most
 * `FINISHED_SCAN_MAX` legs a run). The chain no longer holds these legs, so the rows can't be
 * checked against it. Decrypted values are kept in memory only, as the open scan's are
 * (`useFinishedOversightLegs`).
 */
export function FinishedLegs() {
  const { client, status } = useIndexer();
  const { assetDetailsMap } = useAsset();
  const { walk, state, error, busy, run, readWithoutLimit } =
    useFinishedOversightLegs();

  if (status.state !== 'ready' || !client) return null;

  const running = state === 'loading';
  return (
    <Stack gap="xs" data-testid="oversight-finished">
      <Title order={4}>Finished transfers</Title>
      <Text size="xs" c="dimmed">
        {OVERSIGHT_COPY.finished}
      </Text>
      <Group gap="sm">
        <Button
          size="xs"
          variant="light"
          leftSection={<IconDatabase size={14} />}
          loading={running}
          onClick={() => void run(false)}
        >
          Scan finished transfers
        </Button>
        {walk && !walk.complete && (
          <Button
            size="xs"
            variant="default"
            disabled={running}
            onClick={() => void run(true)}
          >
            Scan more
          </Button>
        )}
        <Text size="xs" c="dimmed">
          {OVERSIGHT_COPY.finishedScan}
        </Text>
      </Group>
      {error && (
        <Text size="sm" c="red">
          {error}
        </Text>
      )}
      {walk && (
        <Text size="sm">{scanResult(walk.scanned, walk.legs.length)}</Text>
      )}
      {walk?.legs.map((leg) => {
        const asset = leg.values
          ? assetDetailsMap.get(String(leg.values.assetId))
          : undefined;
        return (
          <Card
            key={legKey(leg)}
            withBorder
            padding="sm"
            radius="sm"
            data-testid="oversight-finished-leg"
          >
            <Stack gap={4}>
              <Group gap="xs">
                <FromIndexerBadge />
                <RoleBadge
                  role={leg.role}
                  label={roleLabel(leg.role, leg.roleIndex)}
                />
                <TruncatedWithCopy value={leg.settlementId} size="xs" />
                <Text size="xs">leg {leg.legId}</Text>
                <Text size="xs" c="dimmed">
                  {formatCount(leg.byteLength)} bytes
                  {leg.createdAtMs !== undefined
                    ? `, ${formatDate(leg.createdAtMs)}`
                    : ''}
                  {leg.memo ? `, memo "${leg.memo}"` : ''}
                </Text>
              </Group>
              {leg.read === 'over-limit' || !leg.values ? (
                <Group gap="xs">
                  <Text size="sm">{OVERSIGHT_COPY.overLimit}</Text>
                  <Button
                    size="xs"
                    variant="light"
                    loading={busy}
                    onClick={() => void readWithoutLimit(leg)}
                  >
                    {OVERSIGHT_COPY.readWithoutLimit}
                  </Button>
                </Group>
              ) : (
                <Group gap="md">
                  <Text size="sm" fw={600}>
                    {formatAmount(
                      leg.values.amount.toString(),
                      asset?.decimals ?? 0,
                    )}{' '}
                    <Text span size="xs" c="dimmed">
                      {asset
                        ? `${asset.symbol} (${asset.name}, ID ${leg.values.assetId})`
                        : `asset ${leg.values.assetId}, smallest unit`}
                    </Text>
                  </Text>
                  <Group gap={4}>
                    <Text size="xs" c="dimmed">
                      sender
                    </Text>
                    {leg.values.sender ? (
                      <TruncatedWithCopy value={leg.values.sender} size="xs" />
                    ) : (
                      <Text size="xs">Hidden</Text>
                    )}
                    <Text size="xs" c="dimmed">
                      receiver
                    </Text>
                    {leg.values.receiver ? (
                      <TruncatedWithCopy
                        value={leg.values.receiver}
                        size="xs"
                      />
                    ) : (
                      <Text size="xs">Hidden</Text>
                    )}
                  </Group>
                </Group>
              )}
            </Stack>
          </Card>
        );
      })}
    </Stack>
  );
}
