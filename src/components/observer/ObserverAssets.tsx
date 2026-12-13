import { AssetBrowser } from '@/components/indexer/AssetBrowser';
import { Stack, Title } from '@mantine/core';
import { assetsLine } from './observerCopy';

/** The network's assets with their total supply, read-only (`AssetBrowser`, without Register). */
export function ObserverAssets() {
  return (
    <Stack gap="xs" data-testid="observer-assets">
      <Title order={5}>Assets</Title>
      <AssetBrowser readOnly boundary={assetsLine()} />
    </Stack>
  );
}
