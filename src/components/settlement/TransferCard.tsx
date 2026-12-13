import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import { LegStatusBadge, SettlementStatusBadge } from '@/components/status';
import type { SettlementRecord } from '@/types/settlement';
import { formatDate } from '@/utils/formatDate';
import { Badge, Button, Card, Group, Loader, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { OutcomeUnknownBadge } from './OutcomeUnknownBadge';
import { TransferRoleBadges } from './TransferRoleBadges';
import { finalizationText, sortedMediators } from './settlementStatusText';
import type { TransferRowView } from './transferListView';

/** One transfer of My transfers as a card; "View details" opens it. */
export function TransferCard({
  row: { settlement, chainData, loading, needsAction },
  onOpen,
  onRemoved,
}: {
  row: TransferRowView;
  onOpen: (settlement: SettlementRecord) => void;
  /** A transfer with an unknown outcome was removed from this device. */
  onRemoved: () => void;
}) {
  return (
    <Card padding="md" radius="sm" withBorder>
      <Stack gap="xs">
        <Group justify="space-between">
          <Group gap={4}>
            <Text size="xs" c="dimmed">
              Role(s):
            </Text>
            <TransferRoleBadges
              roles={settlement.roles}
              needsAction={needsAction}
            />
          </Group>
          <Text size="xs" c="dimmed">
            {formatDate(settlement.createdAt)}
          </Text>
        </Group>

        <TruncatedWithCopy value={settlement.settlementId} label="ID" />

        {loading ? (
          <Group gap="xs">
            <Loader size="xs" />
            <Text size="xs" c="dimmed">
              Loading details...
            </Text>
          </Group>
        ) : chainData ? (
          <Stack gap="xs">
            <Field label="Status:">
              <SettlementStatusBadge status={chainData.status} />
            </Field>
            <Field label="Legs:">
              <Badge>{chainData.legCount}</Badge>
            </Field>
            {chainData.pendingAffirmations > 0 && (
              <Field label="Awaiting affirmation:">
                <Badge color="orange">{chainData.pendingAffirmations}</Badge>
              </Field>
            )}
            {chainData.pendingFinalizations > 0 && (
              <Field
                label={
                  finalizationText(
                    chainData.status,
                    chainData.pendingFinalizations,
                  ).rowLabel
                }
              >
                <Badge color="yellow">{chainData.pendingFinalizations}</Badge>
              </Field>
            )}

            {chainData.legAffirmations.size > 0 && (
              <Stack gap={4}>
                <Text size="xs" c="dimmed">
                  Affirmations:
                </Text>
                {Array.from(chainData.legAffirmations.entries()).map(
                  ([legId, status]) => (
                    <Group key={legId} gap={4} wrap="wrap">
                      <Text size="xs" c="dimmed" style={{ minWidth: '35px' }}>
                        Leg {legId}:
                      </Text>
                      <LegStatusBadge
                        size="xs"
                        label="Sender"
                        status={status.sender}
                      />
                      <LegStatusBadge
                        size="xs"
                        label="Receiver"
                        status={status.receiver}
                      />
                      {status.mediators.size > 0 &&
                        sortedMediators(status.mediators).map(
                          ([idx, mStatus]) => (
                            <LegStatusBadge
                              key={idx}
                              size="xs"
                              label={`Mediator ${idx + 1}`}
                              status={mStatus}
                            />
                          ),
                        )}
                    </Group>
                  ),
                )}
              </Stack>
            )}

            {chainData.memo && (
              <Stack gap={4}>
                <Text size="xs" c="dimmed">
                  Memo:
                </Text>
                <Text
                  size="xs"
                  style={{ fontStyle: 'italic', wordBreak: 'break-word' }}
                >
                  {chainData.memo}
                </Text>
              </Stack>
            )}
          </Stack>
        ) : settlement.outcomeUnknown ? (
          <OutcomeUnknownBadge settlement={settlement} onRemoved={onRemoved} />
        ) : null}

        <Group gap="xs" mt="xs">
          <Button
            size="xs"
            variant="light"
            fullWidth
            onClick={() => onOpen(settlement)}
          >
            View details
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

/** A dimmed label and its badge, on one line. */
function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <Group gap="xs">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      {children}
    </Group>
  );
}
