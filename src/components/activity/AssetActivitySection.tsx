/**
 * The selected account's activity for an asset, in its drawer: rebuilt here from the key and
 * the chain's public updates (found through the indexer), each row checked against the leaf the
 * chain stored. Collapsed until asked for, since it may ask for the key.
 */

import { BOUNDARY } from '@/components/indexer/indexerCopy';
import { IndexerLagNote } from '@/components/indexer/IndexerLagNote';
import { IndexerUnavailableNote } from '@/components/indexer/IndexerUnavailableNote';
import { SettlementDetailsModal } from '@/components/settlement/SettlementDetailsModal';
import { useAssetActivity } from '@/hooks/useAssetActivity';
import { useIndexer } from '@/hooks/useIndexer';
import { formatDateTime } from '@/utils/formatDate';
import { formatAmount } from '@/utils/tokenAmount';
import {
  Alert,
  Badge,
  Box,
  Button,
  Collapse,
  Group,
  Loader,
  Stack,
  Text,
  UnstyledButton,
} from '@mantine/core';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { useMemo, useState } from 'react';
import { ActivityRowDetails } from './ActivityRowDetails';
import {
  NOT_REGISTERED_TEXT,
  REGISTRATION_MISMATCH_TEXT,
  REGISTRATION_TOO_FAR_TEXT,
  compareWalkToLocal,
  rowTitle,
  signedAmount,
} from './activityView';

export function AssetActivitySection({
  assetId,
  decimals,
  local,
  onCheckState,
}: {
  assetId: string;
  decimals: number;
  /** The state saved on this device: its commitment, and whether it has a pending update. */
  local: { commitment: string; hasPending: boolean } | null;
  /** Runs the state health check (chain only) for this asset. */
  onCheckState?: () => void;
}) {
  const { client, status, refresh } = useIndexer();
  const activity = useAssetActivity(assetId);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [transfer, setTransfer] = useState<{ id: string; leg: number } | null>(
    null,
  );
  const newestFirst = useMemo(
    () => [...activity.rows].reverse(),
    [activity.rows],
  );
  const comparison =
    activity.state === 'ready' && activity.end && activity.commitment
      ? compareWalkToLocal({
          walkCommitment: activity.commitment,
          end: activity.end,
          local,
          indexerLevel: status.state === 'ready' ? status.level : 'synced',
          blocksBehind: status.state === 'ready' ? status.blocksBehind : 0,
        })
      : null;

  const show = () => {
    setOpen(true);
    if (activity.state === 'idle') void activity.load();
  };

  return (
    <div data-testid="asset-activity">
      <Group justify="space-between" mb="xs">
        <Text size="sm" fw={600}>
          Activity
        </Text>
        {!open ? (
          <Button size="xs" variant="light" onClick={show} disabled={!client}>
            Show activity
          </Button>
        ) : (
          <Button size="xs" variant="subtle" onClick={() => setOpen(false)}>
            Hide
          </Button>
        )}
      </Group>
      {!client ? (
        <IndexerUnavailableNote
          status={status}
          feature="activity"
          onRetry={() => void refresh()}
        />
      ) : (
        <Stack gap="xs">
          <Text size="xs" c="dimmed" data-testid="activity-boundary">
            {BOUNDARY.activity}
          </Text>
          <Text size="xs" c="dimmed" opacity={0.8}>
            {BOUNDARY.activityLookup}
          </Text>
          <Collapse in={open}>
            <Stack gap="xs">
              <IndexerLagNote status={status} />
              {activity.state === 'mismatch' && (
                <Alert color="gray">{REGISTRATION_MISMATCH_TEXT}</Alert>
              )}
              {activity.state === 'not-registered' && (
                <Alert color="gray">{NOT_REGISTERED_TEXT}</Alert>
              )}
              {activity.state === 'registration-too-far' && (
                <Alert color="gray">{REGISTRATION_TOO_FAR_TEXT}</Alert>
              )}
              {activity.state === 'error' && (
                <Alert color="red" title="Activity could not be loaded">
                  <Text size="sm">{activity.error}</Text>
                </Alert>
              )}
              {activity.state === 'loading' && activity.rows.length === 0 && (
                <Group gap="xs">
                  <Loader size="xs" />
                  <Text size="sm" c="dimmed">
                    Rebuilding the activity from your key…
                  </Text>
                </Group>
              )}
              {activity.rows.length > 0 && (
                // Stacked rows, not a table: readable at 390 px with no sideways scroll.
                <Stack gap={0} data-testid="activity-rows">
                  {newestFirst.map((row) => {
                    const isOpen = expanded === row.updateId;
                    return (
                      <Box
                        key={row.updateId}
                        py={6}
                        style={{
                          borderTop:
                            '1px solid var(--mantine-color-default-border)',
                        }}
                      >
                        <UnstyledButton
                          w="100%"
                          data-testid={`activity-row-${row.kind}`}
                          aria-expanded={isOpen}
                          onClick={() =>
                            setExpanded(isOpen ? null : row.updateId)
                          }
                        >
                          <Group
                            justify="space-between"
                            align="flex-start"
                            wrap="nowrap"
                            gap="xs"
                          >
                            <Group gap={6} align="flex-start" wrap="nowrap">
                              <Box pt={3}>
                                {isOpen ? (
                                  <IconChevronDown size={14} />
                                ) : (
                                  <IconChevronRight size={14} />
                                )}
                              </Box>
                              <Stack gap={0}>
                                <Group gap={4}>
                                  <Text size="sm">{rowTitle(row.kind)}</Text>
                                  {!row.final && (
                                    <Badge size="xs" color="yellow">
                                      not final yet
                                    </Badge>
                                  )}
                                </Group>
                                <Text size="xs" c="dimmed">
                                  {row.atMs !== null
                                    ? formatDateTime(row.atMs)
                                    : 'Date not known'}
                                </Text>
                              </Stack>
                            </Group>
                            <Stack gap={0} align="flex-end">
                              <Text
                                size="sm"
                                c={
                                  row.direction === 'in'
                                    ? 'teal'
                                    : row.direction === 'out'
                                      ? 'red'
                                      : undefined
                                }
                              >
                                {signedAmount(
                                  row.amount,
                                  row.direction,
                                  decimals,
                                )}
                              </Text>
                              <Text size="xs" c="dimmed">
                                Balance{' '}
                                {formatAmount(row.balanceAfter, decimals)}
                              </Text>
                            </Stack>
                          </Group>
                        </UnstyledButton>
                        {isOpen && (
                          <Box pt="xs" pl={20}>
                            <ActivityRowDetails
                              row={row}
                              decimals={decimals}
                              onOpenTransfer={(id, leg) =>
                                setTransfer({ id, leg })
                              }
                            />
                          </Box>
                        )}
                      </Box>
                    );
                  })}
                </Stack>
              )}
              {comparison && (
                <Alert
                  color={comparison.result === 'matches' ? 'teal' : 'yellow'}
                  data-testid="activity-comparison"
                  data-result={comparison.result}
                >
                  <Stack gap={4}>
                    <Text size="sm">{comparison.line}</Text>
                    {comparison.result === 'local-pending' && (
                      <Text size="xs" c="dimmed">
                        See State health above.
                      </Text>
                    )}
                    {comparison.result === 'differs' && onCheckState && (
                      <Group>
                        <Button
                          size="xs"
                          variant="default"
                          onClick={onCheckState}
                        >
                          Check the saved state
                        </Button>
                      </Group>
                    )}
                  </Stack>
                </Alert>
              )}
              {activity.rows.length > 0 && (
                <Group gap="xs">
                  {activity.end === 'more' && (
                    <Button
                      size="xs"
                      variant="light"
                      loading={activity.state === 'loading'}
                      onClick={() => void activity.load()}
                    >
                      Load more
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant="default"
                    loading={activity.state === 'loading'}
                    onClick={() => void activity.load()}
                  >
                    Refresh
                  </Button>
                </Group>
              )}
            </Stack>
          </Collapse>
        </Stack>
      )}
      {transfer && (
        <SettlementDetailsModal
          opened
          onClose={() => setTransfer(null)}
          settlementId={transfer.id}
          initialLegId={transfer.leg}
        />
      )}
    </div>
  );
}
