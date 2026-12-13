import { usePolymesh } from '@/hooks/usePolymesh';
import { dartWorker } from '@/services/confidential/dartWorkerClient';
import { Text } from '@mantine/core';
import { useSyncExternalStore } from 'react';

/**
 * The DART library version as the running library reports it (`version()`, sent by the worker
 * when it loads), and the connected chain's spec version. Reading it does not start the worker.
 */
export function LibraryVersion() {
  const version = useSyncExternalStore(
    dartWorker.subscribeLibraryVersion,
    dartWorker.getLibraryVersion,
  );
  const { polkadotApi } = usePolymesh();
  const spec = polkadotApi?.runtimeVersion.specVersion.toNumber();
  return (
    <Text size="xs" c="dimmed" px="xs" data-testid="library-version">
      {version
        ? `@polymesh/dart-wasm ${version}${spec !== undefined ? ` · Polymesh spec ${spec}` : ''}`
        : '@polymesh/dart-wasm: loads on first use'}
    </Text>
  );
}
