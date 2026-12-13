/**
 * A finalized transfer's legs, which the chain has removed, decrypted from the indexer's copy.
 * Read-only: a finalized transfer has no action left. Not verified: anyone can encrypt a leg to a
 * public key, and the chain no longer holds the leg, so what is shown can't be checked against
 * it. The request names one settlement, so the indexer learns this browser is interested in it
 * (`BOUNDARY.finalizedLookup`).
 *
 * Each leg is decrypted as its sender or receiver first, then as an auditor or mediator
 * (`decryptEncryptedLegLazily`, with the key's bounds from `useKeyHolderBounds`). A leg the key
 * reads but whose amount is over the limit (`AmountMismatch`) can be read again without one.
 */

import {
  BOUNDARY,
  FINALIZED_LEGS_NOTE,
  FINALIZED_LEGS_OFFER,
} from '@/components/indexer/indexerCopy';
import { FromIndexerBadge, RoleBadge } from '@/components/status';

import {
  OVERSIGHT_COPY,
  cantReadLeg,
} from '@/components/oversight/oversightCopy';
import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import { useAsset } from '@/hooks/useAsset';
import { useIndexer } from '@/hooks/useIndexer';
import { useIndexerFinalizedLegs } from '@/hooks/useIndexerFinalizedLegs';
import { formatAmount } from '@/utils/tokenAmount';
import { Alert, Button, Card, Group, Stack, Text } from '@mantine/core';
import { IconDatabase } from '@tabler/icons-react';

export function IndexerFinalizedLegs({
  settlementId,
}: {
  settlementId: string;
}) {
  const { client } = useIndexer();
  const { assetDetailsMap } = useAsset();
  const { legs, busy, error, decrypt, readUnbounded } =
    useIndexerFinalizedLegs(settlementId);

  if (!client) return null;

  return (
    <Stack gap="xs" data-testid="indexer-finalized-legs">
      {!legs && (
        <Stack gap={4}>
          <Group gap="sm">
            <Text size="sm">{FINALIZED_LEGS_OFFER}</Text>
            <Button
              size="xs"
              variant="light"
              leftSection={<IconDatabase size={14} />}
              loading={busy}
              onClick={() => void decrypt()}
            >
              Decrypt from the indexer
            </Button>
          </Group>
          <Text size="xs" c="dimmed" data-testid="finalized-lookup-boundary">
            {BOUNDARY.finalizedLookup}
          </Text>
        </Stack>
      )}
      {error && (
        <Text size="sm" c="red">
          {error}
        </Text>
      )}
      {legs?.map((leg) => {
        if ('unreadable' in leg) {
          return (
            <Text key={leg.legId} size="sm" c="dimmed">
              {cantReadLeg(leg.legId)}
            </Text>
          );
        }
        if ('failed' in leg) {
          return (
            <Text key={leg.legId} size="sm" c="red">
              Leg {leg.legId}: {leg.failed}
            </Text>
          );
        }
        if ('overLimit' in leg) {
          return (
            <Group
              key={leg.legId}
              gap="sm"
              data-testid="finalized-leg-over-limit"
            >
              <Text size="sm">
                Leg {leg.legId}: {OVERSIGHT_COPY.overLimit}
              </Text>
              <Button
                size="xs"
                variant="light"
                loading={busy}
                onClick={() => void readUnbounded(leg.legId, leg.encryptedHex)}
              >
                {OVERSIGHT_COPY.readWithoutLimit}
              </Button>
            </Group>
          );
        }
        const d = leg.details;
        const asset = assetDetailsMap.get(d.assetId);
        return (
          <Card key={leg.legId} withBorder padding="sm" radius="sm">
            <Stack gap={4}>
              <Group gap="xs">
                <Text size="sm" fw={600}>
                  Leg {d.legId}
                </Text>
                <FromIndexerBadge />
                {d.roles.map((r) => (
                  <RoleBadge key={r} role={r} />
                ))}
              </Group>
              <Group justify="space-between" align="flex-end" gap="xs">
                <Stack gap={0}>
                  <Text size="sm" fw={600}>
                    {asset?.name || 'Unknown asset'}
                  </Text>
                  <Text size="xs" c="dimmed">
                    ID: {d.assetId}
                  </Text>
                </Stack>
                <Text size="sm" fw={600}>
                  {formatAmount(d.amount, asset?.decimals ?? 0)}
                  <Text span c="dimmed" size="xs" ml={4}>
                    {asset
                      ? asset.symbol
                      : 'raw units (asset decimals not loaded)'}
                  </Text>
                </Text>
              </Group>
              <Group gap="xs">
                <Text size="xs" c="dimmed">
                  Sender key
                </Text>
                {d.senderEncryptionKey ? (
                  <TruncatedWithCopy value={d.senderEncryptionKey} size="xs" />
                ) : (
                  <Text size="xs">Hidden</Text>
                )}
              </Group>
              <Group gap="xs">
                <Text size="xs" c="dimmed">
                  Receiver key
                </Text>
                {d.receiverEncryptionKey ? (
                  <TruncatedWithCopy
                    value={d.receiverEncryptionKey}
                    size="xs"
                  />
                ) : (
                  <Text size="xs">Hidden</Text>
                )}
              </Group>
            </Stack>
          </Card>
        );
      })}
      {legs && (
        <Alert color="gray" py={6}>
          <Text size="xs">{FINALIZED_LEGS_NOTE}</Text>
        </Alert>
      )}
    </Stack>
  );
}
