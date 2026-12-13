/**
 * "Find my transfers" on the My transfers tab: what the indexer can see, the scan button, and
 * how far the scan got. Found transfers join the list below as records.
 */

import { BOUNDARY } from '@/components/indexer/indexerCopy';
import { IndexerLagNote } from '@/components/indexer/IndexerLagNote';
import { IndexerUnavailableNote } from '@/components/indexer/IndexerUnavailableNote';
import { useIndexer } from '@/hooks/useIndexer';
import type { LastScan } from '@/hooks/useTransferScan';
import type { ScanProgress } from '@/services/confidential/legChunks';
import { Alert, Button, Group, Loader, Stack, Text } from '@mantine/core';
import { IconRadar } from '@tabler/icons-react';
import {
  SCAN_NEEDS_ACCOUNT,
  SCAN_STARTING,
  scanButtonLabel,
  scanProgressLine,
  scanResultLine,
  scanStopped,
} from './transferScanView';

export function TransferScanBar({
  scan,
  cancel,
  running,
  progress,
  lastScan,
  error,
  hasKey,
  knownCount,
}: {
  scan: () => void;
  cancel: () => void;
  running: boolean;
  progress: ScanProgress | null;
  lastScan: LastScan | null;
  error: string | null;
  hasKey: boolean;
  /** Legs the account's scans have matched so far. */
  knownCount?: number;
}) {
  const { client, status, refresh } = useIndexer();
  if (!client) {
    return (
      <IndexerUnavailableNote
        status={status}
        feature="scan"
        onRetry={() => void refresh()}
      />
    );
  }
  return (
    <Stack gap="xs" data-testid="transfer-scan">
      <IndexerLagNote status={status} />
      <Alert color="blue" icon={<IconRadar size={18} />}>
        <Stack gap="xs">
          <Text size="sm">{BOUNDARY.scan}</Text>
          <Group gap="sm" wrap="wrap">
            {running ? (
              <>
                <Loader size="xs" />
                <Text size="sm" data-testid="transfer-scan-progress">
                  {progress ? scanProgressLine(progress) : SCAN_STARTING}
                </Text>
                <Button size="xs" variant="default" onClick={cancel}>
                  Cancel
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="xs"
                  onClick={scan}
                  disabled={!hasKey}
                  data-testid="transfer-scan-button"
                >
                  {scanButtonLabel(lastScan !== null)}
                </Button>
                {!hasKey && (
                  <Text size="sm" c="dimmed">
                    {SCAN_NEEDS_ACCOUNT}
                  </Text>
                )}
                {lastScan && (
                  <Text size="sm" c="dimmed" data-testid="transfer-scan-result">
                    {scanResultLine(lastScan, knownCount)}
                  </Text>
                )}
              </>
            )}
          </Group>
          {error && (
            <Text size="sm" c="red">
              {scanStopped(error)}
            </Text>
          )}
        </Stack>
      </Alert>
    </Stack>
  );
}
