import { ChainRecordView, ChainSeesPanel } from '@/components/chain';
import { SectionLabel } from '@/components/common/SectionLabel';
import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import { useChainRecords } from '@/hooks/useChainRecords';
import { plural } from '@/utils/formatText';
import {
  Badge,
  Button,
  Divider,
  Grid,
  Group,
  Paper,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { IconLock } from '@tabler/icons-react';
import { useMemo } from 'react';
import { OBSERVER_COPY } from './observerCopy';
import type { LegReading, ObserverLeg, ViewMode } from './observerView';
import { contentCells, publicCells } from './observerView';

/** The grey "Encrypted" chip of a content cell. */
export function EncryptedChip() {
  return (
    <Tooltip label={OBSERVER_COPY.encryptedChip} multiline w={280} withArrow>
      <Badge
        color="gray"
        leftSection={<IconLock size={12} />}
        data-testid="encrypted-chip"
      >
        Encrypted
      </Badge>
    </Tooltip>
  );
}

function Cell({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <Group gap="xs" wrap="nowrap" justify="space-between">
      <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
        {label}
      </Text>
      <div style={{ minWidth: 0 }}>{children}</div>
    </Group>
  );
}

/**
 * One leg: the public column (the same in both modes) and the contents (asset, amount, sender,
 * receiver), "Encrypted" in observer mode and filled in key mode. Under the public column, this
 * session's transactions on the leg (its chain records).
 */
export function ObserverLegRow({
  settlementId,
  leg,
  mode,
  reading,
  alias,
  onOpenInTransfers,
}: {
  settlementId: string;
  leg: ObserverLeg;
  mode: ViewMode;
  reading: LegReading | undefined;
  alias: string | null;
  onOpenInTransfers?: () => void;
}) {
  const pub = useMemo(() => publicCells(leg), [leg]);
  const contents = contentCells(mode, reading, alias);
  const records = useChainRecords({ settlementId, legId: leg.legId });

  return (
    <Paper withBorder p="sm" radius="sm" data-testid="observer-leg">
      <Text size="sm" fw={600} mb="xs">
        Leg {leg.legId}
      </Text>
      <Grid gutter="md">
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <Stack gap={4} data-testid="observer-leg-public">
            <SectionLabel>Public</SectionLabel>
            {pub.map((c) => (
              <Cell key={c.label} label={c.label}>
                {c.hex ? (
                  <TruncatedWithCopy value={c.value} size="xs" />
                ) : (
                  <Text size="xs">{c.value}</Text>
                )}
              </Cell>
            ))}
          </Stack>
        </Grid.Col>
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <Stack gap={4} data-testid="observer-leg-contents">
            <SectionLabel>Contents</SectionLabel>
            {contents.cells.map((c) => (
              <Cell key={c.label} label={c.label}>
                {c.value === null ? (
                  <EncryptedChip />
                ) : c.hex ? (
                  <TruncatedWithCopy value={c.value} size="xs" />
                ) : (
                  <Text size="xs" fw={600} data-testid="decrypted-value">
                    {c.value}
                  </Text>
                )}
              </Cell>
            ))}
            {mode === 'key' && reading?.kind === 'reading' && (
              <Text size="xs" c="dimmed">
                Reading with the key…
              </Text>
            )}
            {contents.note && (
              <Text size="xs" c="dimmed" data-testid="observer-leg-note">
                {contents.note}
              </Text>
            )}
            {contents.party && onOpenInTransfers && (
              <Group>
                <Button
                  size="compact-xs"
                  variant="light"
                  onClick={onOpenInTransfers}
                >
                  Open in Transfers
                </Button>
              </Group>
            )}
          </Stack>
        </Grid.Col>
      </Grid>
      {records.length > 0 && (
        <>
          <Divider my="xs" />
          <ChainSeesPanel
            summary={`${plural(records.length, 'transaction')} on this leg from this browser in this session`}
          >
            {records.map((r, i) => (
              <Stack gap="xs" key={r.id}>
                {i > 0 && <Divider variant="dashed" />}
                <ChainRecordView record={r.record} />
              </Stack>
            ))}
          </ChainSeesPanel>
        </>
      )}
    </Paper>
  );
}
