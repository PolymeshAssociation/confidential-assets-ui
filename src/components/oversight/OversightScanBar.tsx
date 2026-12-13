import { CHAIN_LEG_SCAN_MAX } from '@/services/confidential/chainLegScan';
import type { ScanProgress } from '@/services/confidential/legChunks';
import type {
  OversightScanResult,
  OversightSource,
} from '@/services/confidential/oversightScan';
import {
  Badge,
  Button,
  Card,
  Group,
  Progress,
  Stack,
  Text,
} from '@mantine/core';
import { IconRadar } from '@tabler/icons-react';
import { OversightLimit } from './OversightLimit';
import {
  OVERSIGHT_COPY,
  couldNotRead,
  noneReadable,
  resumedScanResult,
  scanChainIncomplete,
  scanChainOnly,
  scanProgress,
  scanResult,
} from './oversightCopy';

export function OversightScanBar({
  source,
  running,
  progress,
  result,
  error,
  onScan,
  onCancel,
}: {
  source: OversightSource;
  running: boolean;
  progress: ScanProgress | null;
  result: OversightScanResult | null;
  error: string | null;
  onScan: () => void;
  onCancel: () => void;
}) {
  const pct =
    progress?.total && progress.total > 0
      ? Math.min(100, (progress.scanned / progress.total) * 100)
      : null;
  return (
    <Card withBorder padding="md" radius="md" data-testid="oversight-scan">
      <Stack gap="xs">
        <Group gap="sm">
          <Badge
            color={source === 'indexer' ? 'blue' : 'gray'}
            data-testid="oversight-source"
          >
            {source === 'indexer'
              ? OVERSIGHT_COPY.sourceIndexer
              : OVERSIGHT_COPY.sourceChainOnly}
          </Badge>
          {running ? (
            <Button size="xs" variant="default" onClick={onCancel}>
              Cancel
            </Button>
          ) : (
            <Button
              size="xs"
              leftSection={<IconRadar size={14} />}
              onClick={onScan}
            >
              Scan
            </Button>
          )}
          {running && progress && (
            <Text size="sm" data-testid="oversight-progress">
              {scanProgress(progress)}
            </Text>
          )}
        </Group>
        {running && pct !== null && <Progress value={pct} size="sm" />}
        {!running && result && (
          <Text size="sm" data-testid="oversight-result">
            {result.resumed
              ? resumedScanResult(result.scanned, result.legs.length)
              : result.legs.length === 0
                ? noneReadable(result.scanned)
                : scanResult(result.scanned, result.legs.length)}
            {result.unreadable > 0 ? ` ${couldNotRead(result.unreadable)}` : ''}
          </Text>
        )}
        {result && !result.complete && result.max !== undefined && (
          <Text size="sm" c="orange">
            {scanChainIncomplete(result.max)}
          </Text>
        )}
        {error && (
          <Text size="sm" c="red">
            {error}
          </Text>
        )}
        <Stack gap={2}>
          <Text size="xs" c="dimmed">
            {source === 'indexer'
              ? OVERSIGHT_COPY.scanIndexer
              : scanChainOnly(CHAIN_LEG_SCAN_MAX)}
          </Text>
          {source === 'chain' && (
            <Text size="xs" c="dimmed">
              {OVERSIGHT_COPY.chainOnlyLimits}
            </Text>
          )}
          <Text size="xs" c="dimmed">
            {OVERSIGHT_COPY.confirm}
          </Text>
          <Text size="xs" c="dimmed">
            {OVERSIGHT_COPY.memory}
          </Text>
          <Text size="xs" c="dimmed">
            {OVERSIGHT_COPY.stored}
          </Text>
        </Stack>
        <OversightLimit />
      </Stack>
    </Card>
  );
}
